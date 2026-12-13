// Проверка: не отдал ли детектор разным лицам одного кадра один и тот же вектор.
// У разных людей векторы заметно различаются; практически совпавшие векторы у двух лиц в одном
// кадре означают, что вектор посчитан для одного лица (общий буфер), а не для каждого.

export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d === 0 ? 0 : dot / d;
}

// true, если среди векторов есть два практически одинаковых. Пустые и отсутствующие пропускаются.
export function haveSharedVectors(vectors: (number[] | null)[], eps = 1e-4): boolean {
  const list = vectors.filter((v): v is number[] => v !== null && v.length > 0);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      if (cosine(list[i], list[j]) >= 1 - eps) return true;
    }
  }
  return false;
}

// Разбивает лица кадра на две группы:
// - unique: лица, чей вектор НЕ совпадает ни с каким другим лицом в этом кадре
// - shared: лица, у которых вектор продублирован (общий буфер)
export function splitBySharedVectors<T extends { vector: number[] | null }>(
  items: T[],
  eps = 1e-4
): { unique: T[]; shared: T[]; representative: number[] | null } {
  const isShared = new Array<boolean>(items.length).fill(false);
  let representative: number[] | null = null;

  for (let i = 0; i < items.length; i += 1) {
    const vi = items[i].vector;
    if (!vi || vi.length === 0) continue;
    for (let j = i + 1; j < items.length; j += 1) {
      const vj = items[j].vector;
      if (!vj || vj.length === 0) continue;
      if (cosine(vi, vj) >= 1 - eps) {
        isShared[i] = true;
        isShared[j] = true;
        if (!representative) representative = vi;
      }
    }
  }

  const unique: T[] = [];
  const shared: T[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (isShared[i]) shared.push(items[i]);
    else unique.push(items[i]);
  }
  return { unique, shared, representative };
}
