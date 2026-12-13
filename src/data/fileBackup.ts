import type { Teacher } from '../domain/Teacher';

// Формат файла экспорта/импорта преподавателей.
// Совместим с teachers_seed.json, но поддерживает все фото преподавателя (поле photos).
// Векторы лиц в файл не сохраняются: при импорте они считаются моделью на телефоне.
export type ExportedTeacher = {
  fullName: string;
  department: string;
  description: string;
  photos: string[]; // base64 JPEG без префикса, в порядке ячеек
  photoBase64?: string | null; // первое фото для совместимости со старым форматом seed
};

export type TeacherBackupFile = {
  version: number;
  exportedAt: string;
  teachers: ExportedTeacher[];
};

export function serializeTeachersBackup(
  items: { teacher: Teacher; photos: string[] }[],
  now: Date = new Date()
): string {
  const payload: TeacherBackupFile = {
    version: 2,
    exportedAt: now.toISOString(),
    teachers: items.map(({ teacher, photos }) => ({
      fullName: teacher.fullName.trim(),
      department: teacher.department.trim(),
      description: teacher.description.trim(),
      photos,
      photoBase64: photos[0] ?? null,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

// Разбирает JSON-файл резервной копии или файла в формате teachers_seed.json.
export function parseTeachersBackup(rawJson: string): ExportedTeacher[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Файл повреждён или не является JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Неверный формат файла.');
  }

  const list = (parsed as { teachers?: unknown }).teachers;
  if (!Array.isArray(list)) {
    throw new Error('В файле не найден список "teachers".');
  }

  const out: ExportedTeacher[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const fullName = typeof rec.fullName === 'string' ? rec.fullName.trim() : '';
    if (!fullName) continue;

    const department = typeof rec.department === 'string' ? rec.department.trim() : '';
    const description = typeof rec.description === 'string' ? rec.description.trim() : '';

    const photos: string[] = [];
    if (Array.isArray(rec.photos)) {
      for (const p of rec.photos) {
        if (typeof p === 'string' && p.trim().length > 0) {
          photos.push(p.trim());
        }
      }
    }
    if (
      photos.length === 0 &&
      typeof rec.photoBase64 === 'string' &&
      rec.photoBase64.trim().length > 0
    ) {
      photos.push(rec.photoBase64.trim());
    }

    out.push({
      fullName,
      department,
      description,
      photos,
      photoBase64: photos[0] ?? null,
    });
  }

  if (out.length === 0) {
    throw new Error('В файле нет ни одного преподавателя.');
  }

  return out;
}

// ---------- Работа с файловой системой телефона (ленивая загрузка нативных модулей) ----------

type FsModule = {
  File?: new (...uris: unknown[]) => {
    uri: string;
    write(content: string): void;
    text(): Promise<string>;
  };
  Paths?: { cache: unknown };
  cacheDirectory?: string | null;
  documentDirectory?: string | null;
  writeAsStringAsync?: (uri: string, content: string) => Promise<void>;
  readAsStringAsync?: (uri: string) => Promise<string>;
  StorageAccessFramework?: {
    requestDirectoryPermissionsAsync(): Promise<{ granted: boolean; directoryUri?: string }>;
    createFileAsync(parentUri: string, fileName: string, mimeType: string): Promise<string>;
    writeAsStringAsync?: (uri: string, content: string) => Promise<void>;
  };
};

function loadFs(): FsModule {
  try {
    try {
      return require('expo-file-system/legacy') as FsModule;
    } catch {
      return require('expo-file-system') as FsModule;
    }
  } catch {
    throw new Error(
      'Модуль expo-file-system не установлен в этой сборке. Установите пакеты и пересоберите приложение.'
    );
  }
}

async function writeTempJsonFile(fileName: string, content: string): Promise<string> {
  const fs = loadFs();
  if (typeof fs.writeAsStringAsync === 'function') {
    const dir = fs.cacheDirectory ?? fs.documentDirectory;
    if (!dir) throw new Error('Недоступна папка кэша для сохранения файла.');
    const uri = `${dir.replace(/\/?$/, '/')}${fileName}`;
    await fs.writeAsStringAsync(uri, content);
    return uri;
  }
  if (fs.File && fs.Paths?.cache) {
    const file = new fs.File(fs.Paths.cache, fileName);
    file.write(content);
    return file.uri;
  }
  throw new Error('Не удалось записать файл через expo-file-system.');
}

async function readTextFile(uri: string): Promise<string> {
  const fs = loadFs();
  if (typeof fs.readAsStringAsync === 'function') {
    return fs.readAsStringAsync(uri);
  }
  if (fs.File) {
    const file = new fs.File(uri);
    return file.text();
  }
  const res = await fetch(uri);
  return res.text();
}

function makeBackupFileName(now: Date = new Date()): string {
  const date = now.toISOString().slice(0, 10);
  return `prepodgo_teachers_${date}.json`;
}

// Сохраняет JSON-файл напрямую в выбранную пользователем папку через Android SAF.
// Возвращает имя сохранённого файла или null, если выбор папки был отменён.
export async function saveBackupJsonToFile(json: string): Promise<string | null> {
  const fs = loadFs();
  const saf = fs.StorageAccessFramework;
  const writeFn = saf?.writeAsStringAsync ?? fs.writeAsStringAsync;
  if (!saf || typeof writeFn !== 'function') {
    throw new Error('Прямое сохранение в папку доступно только на Android. Используйте «Поделиться».');
  }

  const perm = await saf.requestDirectoryPermissionsAsync();
  if (!perm.granted || !perm.directoryUri) {
    return null;
  }

  const fileName = makeBackupFileName();
  const fileUri = await saf.createFileAsync(perm.directoryUri, fileName, 'application/json');
  await writeFn(fileUri, json);
  return fileName;
}

// Создаёт JSON-файл во временной папке и открывает системное меню «Поделиться».
export async function shareBackupJson(json: string): Promise<void> {
  let Sharing: {
    isAvailableAsync(): Promise<boolean>;
    shareAsync(url: string, options?: { mimeType?: string; dialogTitle?: string }): Promise<void>;
  };
  try {
    Sharing = require('expo-sharing');
  } catch {
    throw new Error(
      'Модуль expo-sharing не установлен в этой сборке. Выполните npx expo install expo-sharing и пересоберите APK.'
    );
  }

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Отправка файлов недоступна на этом устройстве.');
  }

  const fileName = makeBackupFileName();
  const uri = await writeTempJsonFile(fileName, json);

  await Sharing.shareAsync(uri, {
    mimeType: 'application/json',
    dialogTitle: 'Экспорт преподавателей',
  });
}

// Открывает системный выбор файла и возвращает разобранный список преподавателей (или null при отмене).
export async function pickAndParseBackupFile(): Promise<ExportedTeacher[] | null> {
  let DocumentPicker: {
    getDocumentAsync(options?: {
      type?: string | string[];
      copyToCacheDirectory?: boolean;
    }): Promise<{ canceled?: boolean; assets?: { uri: string }[] | null }>;
  };
  try {
    DocumentPicker = require('expo-document-picker');
  } catch {
    throw new Error(
      'Модуль expo-document-picker не установлен в этой сборке. Выполните npx expo install expo-document-picker и пересоберите APK.'
    );
  }

  const res = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
  });

  if (res.canceled || !res.assets || res.assets.length === 0) {
    return null;
  }

  const text = await readTextFile(res.assets[0].uri);
  return parseTeachersBackup(text);
}
