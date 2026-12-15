import * as ImageManipulator from 'expo-image-manipulator';

// Загрузка списка преподавателей прямо со страниц сайта (без сервера).
// Разбор HTML повторяет tools/scrape_teachers.py: карточки <article class="node-worker">
// внутри блока field-name-field-employees, кафедра берется из h1.page-title,
// список кафедр (режим «все») из меню div.view-list-depart.

export type SiteTeacher = {
  fullName: string;
  department: string;
  post: string; // должность / регалии
  email: string;
  // Кандидаты по порядку: сначала оригинал, потом миниатюра (как в скрипте).
  photoUrls: string[];
};

export type SiteSource = { url: string; allDepartments: boolean };

const FETCH_TIMEOUT_MS = 20000;
const PHOTO_TIMEOUT_MS = 30000;
// Страница, на которой гарантированно есть меню кафедр (как DEFAULT_URL в скрипте).
const FALLBACK_DEPARTMENT_PATH = '/department/kafedra-informatiki';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
};

// В поле source может лежать не чистая ссылка, а подпись вроде
// "https://phystech.cfuv.ru/ (Все кафедры ФТИ)" - вынимаем из нее адрес.
export function parseSource(raw: string, allFlag?: boolean): SiteSource | null {
  const m = raw.match(/https?:\/\/[^\s)]+/i);
  if (!m) return null;
  return { url: m[0], allDepartments: allFlag === true || /все\s+кафедры/i.test(raw) };
}

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { signal: controller.signal, headers: HEADERS });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error('Сайт не ответил вовремя.');
    }
    const hint = /^http:\/\//i.test(url)
      ? ' Ссылка начинается с http://, а Android-сборки по умолчанию блокируют такие соединения.'
      : '';
    throw new Error(
      `Нет соединения с сайтом. Приложение продолжает работать с локальной базой.${hint}`
    );
  } finally {
    clearTimeout(timer);
  }
}

async function getHtml(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, FETCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`Сайт ответил ошибкой ${res.status}.`);
  return res.text();
}

// ---------- Работа с текстом и ссылками ----------

const NAMED: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  laquo: '«',
  raquo: '»',
  ndash: '-',
  mdash: '-',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      } catch {
        return m;
      }
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

function cleanText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function originOf(url: string): string {
  return url.match(/^https?:\/\/[^/?#]+/i)?.[0] ?? '';
}

function resolveUrl(base: string, ref: string): string {
  const r = decodeEntities(ref.trim());
  let url = r;
  if (!/^https?:\/\//i.test(r)) {
    const m = base.match(/^(https?:)\/\/([^/?#]+)([^?#]*)/i);
    if (m) {
      const [, protocol, host, path] = m;
      if (r.startsWith('//')) url = `${protocol}${r}`;
      else if (r.startsWith('/')) url = `${protocol}//${host}${r}`;
      else if (r.startsWith('?')) url = `${protocol}//${host}${path}${r}`;
      else {
        const dir = path.slice(0, path.lastIndexOf('/') + 1) || '/';
        url = `${protocol}//${host}${dir}${r}`;
      }
    }
  }
  // Пробелы и кириллица в адресе: кодируем, только если еще не закодировано.
  if (!url.includes('%') && /[^\x21-\x7E]/.test(url)) url = encodeURI(url);
  return url;
}

// ---------- Разбор страницы кафедры ----------

const CARD_RE =
  /<(?:article|div)[^>]*class\s*=\s*["'][^"']*\bnode-worker\b[^"']*["'][^>]*>/gi;

// HTML поля от его открывающего тега до следующего поля (field-name-field-...).
function fieldHtml(card: string, fieldClass: string): string | null {
  const open = new RegExp(
    `<div[^>]*class\\s*=\\s*["'][^"']*${fieldClass}[^"']*["'][^>]*>`,
    'i'
  ).exec(card);
  if (!open) return null;
  const rest = card.slice(open.index + open[0].length);
  const next = rest.search(/<div[^>]*class\s*=\s*["'][^"']*field-name-field-/i);
  return next < 0 ? rest : rest.slice(0, next);
}

// Текст поля без подписи («E-mail:»), как get_text(strip=True) в скрипте.
function fieldText(card: string, fieldClass: string): string {
  const html = fieldHtml(card, fieldClass);
  if (!html) return '';
  const noLabel = html.replace(
    /<div[^>]*class\s*=\s*["'][^"']*\bfield-label\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
    ''
  );
  return cleanText(noLabel);
}

function photoCandidates(src: string, pageUrl: string): string[] {
  if (!src || src.startsWith('data:') || src.includes('default_worker')) return [];
  const thumb = resolveUrl(pageUrl, src);
  // В Drupal миниатюры лежат в /styles/<стиль>/public/..., оригинал - без этой части.
  const orig = thumb.split('?')[0].replace(/\/styles\/[^/]+\/public\//, '/');
  return orig !== thumb ? [orig, thumb] : [thumb];
}

function parsePage(html: string, pageUrl: string): SiteTeacher[] {
  const titleMatch = html.match(
    /<h1[^>]*class\s*=\s*["'][^"']*\bpage-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i
  );
  const department = titleMatch ? cleanText(titleMatch[1]) : '';

  // Как в скрипте: сотрудники только внутри field-name-field-employees.
  const scopeStart = html.search(/field-name-field-employees/i);
  const scope = scopeStart >= 0 ? html.slice(scopeStart) : html;

  const starts: number[] = [];
  CARD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CARD_RE.exec(scope)) !== null) starts.push(match.index);

  const out: SiteTeacher[] = [];
  for (let i = 0; i < starts.length; i += 1) {
    let card = scope.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : undefined);
    const end = card.search(/<\/article>/i);
    if (end >= 0) card = card.slice(0, end);

    const nameMatch = card.match(
      /class\s*=\s*["'](?:[^"']*\s)?title(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/div>/i
    );
    const fullName = nameMatch ? cleanText(nameMatch[1]) : '';
    if (!fullName) continue;

    let photoUrls: string[] = [];
    const photoHtml = fieldHtml(card, 'field-name-field-uphoto');
    if (photoHtml) {
      const img =
        photoHtml.match(/<img[^>]*?\bdata-src\s*=\s*["']([^"']+)["']/i) ??
        photoHtml.match(/<img[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i);
      if (img) photoUrls = photoCandidates(img[1], pageUrl);
    }

    out.push({
      fullName,
      department,
      post: fieldText(card, 'field-name-field-post'),
      email: fieldText(card, 'field-name-field-email'),
      photoUrls,
    });
  }
  return out;
}

// Ссылки на кафедры из бокового меню (div.view-list-depart).
function parseDepartmentLinks(html: string, pageUrl: string): string[] {
  const i = html.search(/view-list-depart/i);
  if (i < 0) return [];
  const re = /<a[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  const scope = html.slice(i);
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(scope)) !== null) {
    const full = resolveUrl(pageUrl, m[1]);
    if (full.includes('/department/') && !out.includes(full)) out.push(full);
  }
  return out;
}

export type SiteList = { teachers: SiteTeacher[]; failedPages: number };

// Читает одну кафедру или все. onPage(страница, всего страниц, найдено преподавателей).
export async function fetchTeacherList(
  source: SiteSource,
  onPage?: (page: number, pages: number, found: number) => void
): Promise<SiteList> {
  const cache = new Map<string, string>();
  const startHtml = await getHtml(source.url); // ошибка сети здесь - сразу наружу
  cache.set(source.url, startHtml);

  let pageUrls: string[] = [source.url];
  if (source.allDepartments) {
    let links = parseDepartmentLinks(startHtml, source.url);
    if (links.length === 0) {
      // Стартовая страница без меню кафедр (например, главная) - берем страницу кафедры.
      const fallback = originOf(source.url) + FALLBACK_DEPARTMENT_PATH;
      if (fallback !== source.url) {
        const html = await getHtml(fallback);
        cache.set(fallback, html);
        links = parseDepartmentLinks(html, fallback);
      }
    }
    if (links.length === 0) {
      throw new Error('Не найдено меню кафедр на сайте. Возможно, разметка изменилась.');
    }
    pageUrls = links;
  }

  const teachers: SiteTeacher[] = [];
  const seen = new Set<string>();
  let failedPages = 0;

  for (let i = 0; i < pageUrls.length; i += 1) {
    const url = pageUrls[i];
    try {
      const html = cache.get(url) ?? (await getHtml(url));
      for (const t of parsePage(html, url)) {
        const key = t.fullName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        teachers.push(t);
      }
    } catch (e) {
      console.warn('Страница кафедры не загрузилась', url, e);
      failedPages += 1;
    }
    onPage?.(i + 1, pageUrls.length, teachers.length);
  }

  if (teachers.length === 0) {
    throw new Error(
      'Не найдено ни одной карточки преподавателя. Возможно, разметка сайта изменилась.'
    );
  }
  return { teachers, failedPages };
}

// ---------- Фото ----------

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Не удалось прочитать фото'));
        return;
      }
      const b64 = reader.result.slice(reader.result.indexOf(',') + 1);
      const mime = blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
      resolve(`data:${mime};base64,${b64}`);
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать фото'));
    reader.readAsDataURL(blob);
  });
}

async function squareBase64(dataUri: string): Promise<string> {
  const probe = await ImageManipulator.manipulateAsync(dataUri, [], {
    format: ImageManipulator.SaveFormat.JPEG,
  });
  const side = Math.min(probe.width, probe.height);
  if (side < 16) throw new Error('Фото слишком маленькое');

  // У портретных фото лицо обычно ближе к верху: режем квадрат с небольшим сдвигом вверх.
  const originX = Math.floor((probe.width - side) / 2);
  const originY =
    probe.height > probe.width
      ? Math.floor((probe.height - side) * 0.12)
      : Math.floor((probe.height - side) / 2);

  const out = await ImageManipulator.manipulateAsync(
    probe.uri,
    [
      { crop: { originX, originY, width: side, height: side } },
      { resize: { width: 256, height: 256 } },
    ],
    { format: ImageManipulator.SaveFormat.JPEG, compress: 0.85, base64: true }
  );
  if (!out.base64) throw new Error('Не удалось обработать фото');
  return out.base64;
}

// Пробует ссылки по очереди (оригинал, потом миниатюра). Результат - квадрат 256x256
// JPEG в base64 без префикса, как фото в teachers_seed.json.
// ImageManipulator не принимает http-ссылки, поэтому фото сначала превращается в data-URI.
export async function downloadPhotoBase64(photoUrls: string[]): Promise<string> {
  let lastError: unknown = new Error('Нет ссылки на фото');
  for (const url of photoUrls) {
    try {
      const res = await fetchWithTimeout(url, PHOTO_TIMEOUT_MS);
      if (!res.ok) throw new Error(`Фото недоступно (${res.status})`);
      return await squareBase64(await blobToDataUri(await res.blob()));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
