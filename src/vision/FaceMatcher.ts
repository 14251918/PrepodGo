export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export type Reference = { teacherId: string; vector: number[] };

// Лучший эталон по косинусному сходству. Решение match/unknown принимает
// вызывающий код, сравнивая similarity с порогом из настроек.
export function findBestMatch(
  embedding: number[],
  references: Reference[]
): { teacherId: string; similarity: number } | null {
  let best: { teacherId: string; similarity: number } | null = null;
  for (const ref of references) {
    const similarity = cosineSimilarity(embedding, ref.vector);
    if (best === null || similarity > best.similarity) {
      best = { teacherId: ref.teacherId, similarity };
    }
  }
  return best;
}
