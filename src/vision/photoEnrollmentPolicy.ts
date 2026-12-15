import { cosineSimilarity } from './FaceMatcher';
import type { Reference } from './FaceMatcher';

export const DEFAULT_ENROLLMENT_THRESHOLD = 0.6;
export const ENROLLMENT_MARGIN = 0.06;
export const enrollmentThreshold = (recognition: number, enrollment: number) => Math.max(recognition, enrollment);

export function rankPhoto(vector: number[], refs: Reference[]) {
  const scores = new Map<string, number>();
  if (!vector.length || !vector.every(Number.isFinite) || !vector.some((v) => v !== 0)) return [];
  for (const ref of refs) {
    if (ref.vector.length !== vector.length || !ref.vector.every(Number.isFinite) || !ref.vector.some((v) => v !== 0)) continue;
    const score = cosineSimilarity(vector, ref.vector);
    if (Number.isFinite(score)) scores.set(ref.teacherId, Math.max(scores.get(ref.teacherId) ?? -Infinity, score));
  }
  return Array.from(scores, ([teacherId, similarity]) => ({ teacherId, similarity }))
    .sort((a, b) => b.similarity - a.similarity);
}

export function galleryWarning(vector: number[], refs: Reference[], targetId: string | undefined, threshold: number) {
  const ranked = rankPhoto(vector, refs);
  const best = ranked[0];
  const target = ranked.find((r) => r.teacherId === targetId);
  if (!best) return { kind: 'no-references' as const };
  if (best.teacherId !== targetId && best.similarity >= threshold) return { kind: 'other' as const, best };
  if (!target || target.similarity < threshold) return { kind: 'low' as const, best, target };
  return null;
}

export function livePhotoMatch(vector: number[], refs: Reference[], targetId: string, threshold: number) {
  const [best, second] = rankPhoto(vector, refs);
  if (!best || best.teacherId !== targetId || best.similarity < threshold || best.similarity - (second?.similarity ?? 0) < ENROLLMENT_MARGIN) return null;
  return best;
}
