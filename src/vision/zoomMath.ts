// Математика зума: щипок двумя пальцами и кнопки ×1 ×2 ×5. Чистая логика, проверяется тестами.

// Кнопки быстрого зума (в тех же единицах, что у камеры телефона: ×1 это обычный вид).
export const ZOOM_PRESETS = [1, 2, 5];

// Насколько чувствителен щипок. 1 - один в один (раздвинули пальцы вдвое = увеличили вдвое),
// больше 1 - отзывчивее. Подобрано на глаз после замечания, что нативный жест вял.
export const PINCH_SENSITIVITY = 1.5;

export function clampZoom(zoom: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, zoom));
}

// Новый зум по расстоянию между пальцами: меняется в степени, поэтому растет плавно и пропорционально.
export function pinchZoom(
  startZoom: number,
  startDist: number,
  dist: number,
  sensitivity: number = PINCH_SENSITIVITY
): number {
  if (!(startDist > 0) || !(dist > 0)) return startZoom;
  return startZoom * Math.pow(dist / startDist, sensitivity);
}

// Какая из кнопок «активная»: ближайшая к текущему зуму среди доступных.
export function activePreset(current: number, presets: number[], available: boolean[]): number {
  let best = -1;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < presets.length; i += 1) {
    if (!available[i]) continue;
    const diff = Math.abs(presets[i] - current);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

// «×1», «×2», «×2.3»
export function formatZoom(zoom: number): string {
  const r = Math.round(zoom * 10) / 10;
  return `×${Number.isInteger(r) ? r : r.toFixed(1)}`;
}
