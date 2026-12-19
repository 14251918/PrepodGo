import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { faceDetector, faceEmbedder } from './index';
import { safeSquareAround, squareAround } from './FaceDetector';
import { FAIL_TEXT } from './FaceEmbedder';
import { STORE_SIZE, toEmbedderInput } from './imageSizes';
import type { FaceEmbedding } from '../domain/Recognition';

export type AutoFacePhoto = { thumb: string; embedding: FaceEmbedding };
export const photoDataUri = (base64: string) => `data:image/jpeg;base64,${base64.replace(/^data:image\/[^;]+;base64,/, '')}`;

// Не переносим пороги yaw/pitch пошагового режима: для нового кадра нужен
// найденный bbox и рабочий эмбеддинг, а для сканера - отдельная проверка сходства.
export async function autoFacePhoto(uri: string): Promise<AutoFacePhoto> {
  if (!faceDetector.isReal) throw new Error('Детектор лиц недоступен.');
  const temp = new Set<string>();
  const opts = { format: ImageManipulator.SaveFormat.JPEG, compress: 0.93, base64: true };
  try {
    const norm = await ImageManipulator.manipulateAsync(uri, [], opts);
    if (norm.uri !== uri) temp.add(norm.uri);
    const largest = Math.max(norm.width, norm.height);
    const probe = largest > 1600 ? await ImageManipulator.manipulateAsync(norm.uri,
      [{ resize: norm.width >= norm.height ? { width: 1600 } : { height: 1600 } }], opts) : norm;
    if (probe.uri !== uri) temp.add(probe.uri);
    if (!probe.base64) throw new Error('Не удалось прочитать фото.');
    await new Promise<void>((r) => setTimeout(r, 0));
    const found = await faceDetector.detect(probe.base64);
    if (!found) throw new Error('На фото не найдено лицо. Выберите другой снимок или используйте ручную рамку.');
    const sx = norm.width / probe.width, sy = norm.height / probe.height;
    const face = { x: found.x * sx, y: found.y * sy, w: found.w * sx, h: found.h * sy };
    if (Math.min(face.w, face.h) < 48) throw new Error('Лицо слишком маленькое на исходном фото.');
    if (face.x < -face.w * 0.1 || face.y < -face.h * 0.1 || face.x + face.w > norm.width + face.w * 0.1 || face.y + face.h > norm.height + face.h * 0.1) {
      throw new Error('Лицо выходит за границы кадра.');
    }
    const rect = squareAround(face, norm.width, norm.height);
    const crop = await ImageManipulator.manipulateAsync(norm.uri, [
      { crop: { originX: rect.x, originY: rect.y, width: rect.size, height: rect.size } },
      { resize: { width: STORE_SIZE, height: STORE_SIZE } },
    ], opts);
    if (crop.uri !== uri) temp.add(crop.uri);
    if (!crop.base64) throw new Error('Не удалось вырезать лицо.');
    const result = await faceEmbedder.embed(await toEmbedderInput(crop.base64));
    if (!result.ok) throw new Error(FAIL_TEXT[result.reason]);
    return { thumb: crop.base64, embedding: result.embedding };
  } finally {
    for (const path of temp) {
      try { await FileSystem.deleteAsync(path, { idempotent: true }); } catch { /* cache cleanup */ }
    }
  }
}

// Извлекает все подходящие лица с одного фото (для умной пакетной загрузки).
// Возвращает массив вырезанных лиц с эмбеддингами; мелкие фоновые лица отсеиваются.
export async function autoFacePhotos(
  uri: string,
  options?: { maxFaces?: number }
): Promise<AutoFacePhoto[]> {
  if (!faceDetector.isReal) throw new Error('Детектор лиц недоступен.');
  const maxFaces = options?.maxFaces ?? 6;
  const temp = new Set<string>();
  const opts = { format: ImageManipulator.SaveFormat.JPEG, compress: 0.93, base64: true };
  try {
    const norm = await ImageManipulator.manipulateAsync(uri, [], opts);
    if (norm.uri !== uri) temp.add(norm.uri);
    const largest = Math.max(norm.width, norm.height);
    const probe =
      largest > 1600
        ? await ImageManipulator.manipulateAsync(
            norm.uri,
            [{ resize: norm.width >= norm.height ? { width: 1600 } : { height: 1600 } }],
            opts
          )
        : norm;
    if (probe.uri !== uri) temp.add(probe.uri);
    if (!probe.base64) throw new Error('Не удалось прочитать фото.');
    await new Promise<void>((r) => setTimeout(r, 0));

    const foundAll = await faceDetector.detectAll(probe.base64);
    if (foundAll.length === 0) {
      throw new Error('На фото не найдено лицо.');
    }

    const sx = norm.width / probe.width;
    const sy = norm.height / probe.height;
    const scaled = foundAll.map((f) => ({
      x: f.x * sx,
      y: f.y * sy,
      w: f.w * sx,
      h: f.h * sy,
    }));

    const bigEnough = scaled.filter((f) => Math.min(f.w, f.h) >= 48);
    if (bigEnough.length === 0) {
      throw new Error('Лицо слишком маленькое на исходном фото.');
    }

    const inBounds = bigEnough.filter(
      (f) =>
        f.x >= -f.w * 0.1 &&
        f.y >= -f.h * 0.1 &&
        f.x + f.w <= norm.width + f.w * 0.1 &&
        f.y + f.h <= norm.height + f.h * 0.1
    );
    if (inBounds.length === 0) {
      throw new Error('Лицо выходит за границы кадра.');
    }

    const largestMinSide = Math.max(...inBounds.map((f) => Math.min(f.w, f.h)));
    const filtered = inBounds
      .filter((f) => Math.min(f.w, f.h) >= largestMinSide * 0.25)
      .slice(0, maxFaces);

    const results: AutoFacePhoto[] = [];
    for (let i = 0; i < filtered.length; i += 1) {
      const face = filtered[i];
      const others = filtered.filter((_, idx) => idx !== i);
      const rect = safeSquareAround(face, others, norm.width, norm.height);
      const crop = await ImageManipulator.manipulateAsync(
        norm.uri,
        [
          { crop: { originX: rect.x, originY: rect.y, width: rect.size, height: rect.size } },
          { resize: { width: STORE_SIZE, height: STORE_SIZE } },
        ],
        opts
      );
      if (crop.uri !== uri) temp.add(crop.uri);
      if (!crop.base64) continue;
      const result = await faceEmbedder.embed(await toEmbedderInput(crop.base64));
      if (result.ok) {
        results.push({ thumb: crop.base64, embedding: result.embedding });
      }
    }

    if (results.length === 0) {
      throw new Error(FAIL_TEXT.no_face);
    }
    return results;
  } finally {
    for (const path of temp) {
      try {
        await FileSystem.deleteAsync(path, { idempotent: true });
      } catch {
        /* cache cleanup */
      }
    }
  }
}

// Нативный поток уже отдает вырезку конкретного лица. Не вырезаем ее повторно
// по слишком строгим границам: проверяем эмбеддинг именно сохраняемого JPEG.
export async function prepareNativeFaceCrop(base64: string): Promise<AutoFacePhoto> {
  const cache = FileSystem.cacheDirectory;
  if (!cache) throw new Error('Кеш камеры недоступен.');
  const path = `${cache}enrollment-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
  const temp = new Set<string>([path]);
  try {
    await FileSystem.writeAsStringAsync(path, base64.replace(/^data:image\/[^;]+;base64,/, '').replace(/\s/g, ''), { encoding: FileSystem.EncodingType.Base64 });
    // Сначала пытаемся вырезать bbox; если вырезка уже выровнена нативным модулем,
    // сохраняем ее без повторной обрезки (эмбеддер все равно проверяет наличие лица).
    try { return await autoFacePhoto(path); } catch { /* aligned native face may fill the image */ }
    const normalized = await ImageManipulator.manipulateAsync(path, [], {
      format: ImageManipulator.SaveFormat.JPEG, compress: 0.93, base64: true,
    });
    if (normalized.uri !== path) temp.add(normalized.uri);
    if (!normalized.base64 || normalized.width !== normalized.height || normalized.width < 48) throw new Error('Не удалось подготовить индивидуальное фото лица.');
    const result = await faceEmbedder.embed(await toEmbedderInput(normalized.base64));
    if (!result.ok) throw new Error(FAIL_TEXT[result.reason]);
    return { thumb: normalized.base64, embedding: result.embedding };
  } finally {
    for (const uri of temp) {
      try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* cache cleanup */ }
    }
  }
}
