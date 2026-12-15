import type { DetectedFaceInfo } from './FaceDetector';

export const GUIDED_COUNT = 5;
export const GUIDED_STEPS = [
  'Наведите камеру прямо на лицо',
  'Переместите телефон по дуге в любую сторону',
  'Переместите телефон по дуге на противоположную сторону',
  'Вернитесь к центру, поднимите или опустите телефон',
  'Переместите телефон на противоположную высоту',
] as const;

export type Pose = { yaw: number; pitch: number };
export type PoseCheck = { ok: true } | { ok: false; message: string };
const reject = (message: string): PoseCheck => ({ ok: false, message });

// Знаки углов зависят от зеркальности и ориентации камеры. Запоминаем знак
// первого поворота и требуем противоположный, не полагаясь на «лево/право».
export function checkGuidedPose(
  face: DetectedFaceInfo | null, width: number, height: number,
  step: number, previous: readonly Pose[]
): PoseCheck {
  if (!face) return reject('Поместите лицо в овал.');
  const { x, y, w, h, yaw, pitch, roll } = face;
  if (![width, height, x, y, w, h, yaw, pitch, roll].every(Number.isFinite) || width <= 0 || height <= 0 || w <= 0 || h <= 0)
    return reject('Не удалось измерить лицо. Повторите попытку.');
  const share = w / Math.min(width, height);
  if (share < 0.28) return reject('Поднесите телефон немного ближе.');
  if (share > 0.70 || x < 0 || y < 0 || x + w > width || y + h > height)
    return reject('Отодвиньте телефон: лицо должно быть целиком в кадре.');
  if (Math.abs((x + w / 2) / width - 0.5) > 0.19 || Math.abs((y + h / 2) / height - 0.5) > 0.19)
    return reject('Наведите телефон так, чтобы лицо было в центре овала.');
  if (Math.abs(roll) > 12) return reject('Держите телефон ровно, не поворачивайте его вокруг оси объектива.');
  if (step === 0) {
    if (Math.abs(yaw) > 10 || Math.abs(pitch) > 10) return reject(GUIDED_STEPS[0]);
  } else if (step === 1 || step === 2) {
    if (Math.abs(pitch) > 12) return reject('Держите телефон на уровне лица, двигайтесь по дуге.');
    if (Math.abs(yaw) > 30) return reject('Переместите телефон немного ближе к положению анфас.');
    if (Math.abs(yaw) < 14 || (step === 2 && (!previous[1] || yaw * previous[1].yaw >= 0)))
      return reject(GUIDED_STEPS[step]);
  } else if (step === 3 || step === 4) {
    if (Math.abs(yaw) > 10) return reject('Верните телефон прямо перед лицом, меняйте только высоту.');
    if (Math.abs(pitch) > 23) return reject('Верните телефон немного ближе к уровню лица.');
    if (Math.abs(pitch) < 12 || (step === 4 && (!previous[3] || pitch * previous[3].pitch >= 0)))
      return reject(GUIDED_STEPS[step]);
  } else return reject('Неизвестный этап съёмки.');
  return { ok: true };
}
