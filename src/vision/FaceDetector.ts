// Квадратная рамка лица в пикселях изображения (x, y — левый верхний угол).
export type FaceRect = { x: number; y: number; size: number };

// Найденное лицо: прямоугольник ML Kit в пикселях изображения и углы поворота головы (градусы).
export type DetectedFaceInfo = {
  x: number;
  y: number;
  w: number;
  h: number;
  yaw: number;
  pitch: number;
  roll: number;
};

// Ищет лицо на статичном фото (галерея, снимок при добавлении преподавателя).
export interface FaceDetector {
  // false — настоящего детектора нет (нет нативного модуля), интерфейс честно об этом говорит.
  readonly isReal: boolean;
  // base64 — JPEG без префикса. Пакет ML Kit возвращает только ПЕРВОЕ найденное лицо,
  // не обязательно крупнейшее. Координаты — в пикселях этого же изображения.
  detect(base64: string): Promise<DetectedFaceInfo | null>;
}

// Во сколько раз квадрат вокруг лица больше самой рамки лица (запас на лоб, подбородок, уши).
// Подобрано на глаз, не проверено на реальных данных.
export const FACE_MARGIN = 1.5;

// Квадрат вокруг лица: центрируется по рамке, не выходит за границы изображения.
export function squareAround(
  face: { x: number; y: number; w: number; h: number },
  imgW: number,
  imgH: number,
  margin: number = FACE_MARGIN
): FaceRect {
  const cx = face.x + face.w / 2;
  const cy = face.y + face.h / 2;
  const maxSide = Math.min(imgW, imgH);
  const size = Math.round(Math.min(maxSide, Math.max(face.w, face.h) * margin));
  const x = Math.round(Math.min(Math.max(0, cx - size / 2), imgW - size));
  const y = Math.round(Math.min(Math.max(0, cy - size / 2), imgH - size));
  return { x, y, size };
}

// Запасной вариант, когда нативного модуля нет: лицо не ищет, интерфейс ставит рамку по центру.
export class HeuristicFaceDetector implements FaceDetector {
  readonly isReal = false;

  async detect(_base64: string): Promise<DetectedFaceInfo | null> {
    return null;
  }
}
