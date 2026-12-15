import { faceDetector } from './index';

// Пороги проверки фото при добавлении преподавателя. Подобраны на глаз, на реальных
// данных не проверены: правятся здесь, в одном месте. Сканер позже возьмет углы отсюда же.
export const FACE_LIMITS = {
  yaw: 35, // поворот головы влево/вправо, градусы
  pitch: 25, // наклон вверх/вниз
  roll: 30, // наклон к плечу
  minShare: 0.3, // ширина лица не меньше этой доли стороны фото
  maxCut: 0.1, // насколько рамка лица может выходить за край (доля размера лица)
};

export type EnrollmentCheck = { ok: true } | { ok: false; message: string };

// Проверяет готовое квадратное фото (side - его сторона в пикселях): есть ли на нем
// целое лицо, смотрящее почти в камеру. Если настоящего детектора нет или он упал с ошибкой,
// фото не блокируется (проверить нечем).
export async function verifyEnrollmentPhoto(
  base64: string,
  side: number
): Promise<EnrollmentCheck> {
  if (!faceDetector.isReal) return { ok: true };

  // Даем интерфейсу отрисовать индикатор: сам вызов детектора синхронный.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  let face;
  try {
    face = await faceDetector.detect(base64);
  } catch (error) {
    console.warn('verifyEnrollmentPhoto: детектор не сработал', error);
    return { ok: true };
  }

  if (!face) {
    return {
      ok: false,
      message: 'На выбранной области не найдено лицо. Сдвиньте рамку так, чтобы лицо было в ней целиком.',
    };
  }

  if (
    Math.abs(face.yaw) > FACE_LIMITS.yaw ||
    Math.abs(face.pitch) > FACE_LIMITS.pitch ||
    Math.abs(face.roll) > FACE_LIMITS.roll
  ) {
    return { ok: false, message: 'Лицо повернуто слишком сильно. Нужен снимок почти анфас.' };
  }

  const cut = FACE_LIMITS.maxCut;
  if (
    face.x < -cut * face.w ||
    face.y < -cut * face.h ||
    face.x + face.w > side + cut * face.w ||
    face.y + face.h > side + cut * face.h
  ) {
    return { ok: false, message: 'Лицо обрезано рамкой. Сделайте рамку чуть больше.' };
  }

  if (face.w / side < FACE_LIMITS.minShare) {
    return { ok: false, message: 'Лицо слишком мелкое в рамке. Уменьшите рамку вокруг лица.' };
  }

  return { ok: true };
}
