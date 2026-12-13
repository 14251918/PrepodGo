// Логика ячеек фото (чистые функции, чтобы их можно было проверить тестами).
export const MAX_PHOTOS = 12;

// Первая свободная ячейка, начиная с from и по кругу. -1, если свободных нет.
// Занятые ячейки не перезаписываются никогда.
export function firstFreeFrom<T>(slots: ReadonlyArray<T | null>, from: number): number {
  const n = slots.length;
  if (n === 0) return -1;
  for (let k = 0; k < n; k += 1) {
    const idx = (((from + k) % n) + n) % n;
    if (slots[idx] == null) return idx;
  }
  return -1;
}

export function countFilled<T>(slots: ReadonlyArray<T | null>): number {
  return slots.reduce((acc, s) => acc + (s == null ? 0 : 1), 0);
}

// Сколько ячеек показывать: минимум min, и всегда одна пустая после последней занятой.
export function visibleCellCount<T>(slots: ReadonlyArray<T | null>, min = 4): number {
  let last = -1;
  slots.forEach((s, i) => {
    if (s != null) last = i;
  });
  return Math.min(slots.length, Math.max(min, last + 2));
}
