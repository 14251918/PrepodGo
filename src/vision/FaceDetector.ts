// Квадратная рамка лица в пикселях изображения (x, y - левый верхний угол).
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
  // false - настоящего детектора нет (нет нативного модуля), интерфейс честно об этом говорит.
  readonly isReal: boolean;
  // base64 - JPEG без префикса. Координаты - в пикселях этого же изображения.
  detect(base64: string): Promise<DetectedFaceInfo | null>;
  // Все найденные лица, отсортированные по убыванию площади.
  detectAll(base64: string): Promise<DetectedFaceInfo[]>;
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

// Безопасный квадрат вокруг лица для групповых фото: если центр другого лица попадает
// внутрь обычной рамки, сжимаем отступ до 1.2, чтобы соседи не залезали в кроп.
export function safeSquareAround(
  face: { x: number; y: number; w: number; h: number },
  otherFaces: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
  imgW: number,
  imgH: number,
  margin: number = FACE_MARGIN
): FaceRect {
  const wide = squareAround(face, imgW, imgH, margin);
  const hasOverlap = otherFaces.some((other) => {
    const ocx = other.x + other.w / 2;
    const ocy = other.y + other.h / 2;
    return ocx >= wide.x && ocx <= wide.x + wide.size && ocy >= wide.y && ocy <= wide.y + wide.size;
  });
  return hasOverlap ? squareAround(face, imgW, imgH, Math.min(margin, 1.2)) : wide;
}

// Запасной вариант, когда нативного модуля нет: лицо не ищет, интерфейс ставит рамку по центру.
export class HeuristicFaceDetector implements FaceDetector {
  readonly isReal = false;

  async detect(_base64: string): Promise<DetectedFaceInfo | null> {
    return null;
  }

  async detectAll(_base64: string): Promise<DetectedFaceInfo[]> {
    return [];
  }
}
