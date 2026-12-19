import type { FaceEmbedding } from '../domain/Recognition';
import { MAX_PHOTOS } from '../utils/slots';
import { cosineSimilarity } from './FaceMatcher';
import type { Reference } from './FaceMatcher';
import { rankPhoto } from './photoEnrollmentPolicy';

export type ExtractedFaceItem = {
  id: string;
  sourceIndex: number;
  faceIndex: number;
  thumb: string;
  embedding: FaceEmbedding;
};

export type ExistingTeacherMeta = {
  id: string;
  photosCount: number;
  department?: string;
  existingImages?: string[];
};

export type CandidateHint = {
  teacherId: string;
  similarity: number;
};

export type ClusteredFace = ExtractedFaceItem & {
  similarityToGroup: number;
  lowConfidence: boolean;
  isDuplicateInDb: boolean;
  secondCandidate?: CandidateHint;
  nearMatch?: CandidateHint;
};

export type MatchedGroup = {
  teacherId: string;
  faces: ClusteredFace[];
  availableSlots: number;
  assignedByTarget?: boolean;
};

export type UnknownGroup = {
  id: string;
  faces: ClusteredFace[];
  nearMatch?: CandidateHint;
};

export type BatchClusterResult = {
  matched: MatchedGroup[];
  unknownGroups: UnknownGroup[];
  unknownSingles: UnknownGroup[];
  batchDuplicatesSkipped: number;
};

function isValidVector(v: readonly number[]): boolean {
  return v.length > 0 && v.every(Number.isFinite) && v.some((x) => x !== 0);
}

function l2Normalize(v: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < v.length; i += 1) sumSq += v[i] * v[i];
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm === 0) return [];
  return v.map((x) => x / norm);
}

export function computeCentroid(vectors: readonly number[][]): number[] {
  if (vectors.length === 0) return [];
  const dim = vectors[0].length;
  if (dim === 0) return [];
  const sum = new Array<number>(dim).fill(0);
  let count = 0;
  for (const v of vectors) {
    if (v.length !== dim || !isValidVector(v)) continue;
    const nv = l2Normalize(v);
    if (nv.length !== dim) continue;
    for (let i = 0; i < dim; i += 1) sum[i] += nv[i];
    count += 1;
  }
  return count === 0 ? [] : l2Normalize(sum);
}

function pairSimilarityStats(a: readonly ExtractedFaceItem[], b: readonly ExtractedFaceItem[]): {
  avg: number;
  min: number;
} {
  let sum = 0;
  let min = Infinity;
  let count = 0;
  for (const fa of a) {
    for (const fb of b) {
      const s = cosineSimilarity(fa.embedding.vector, fb.embedding.vector);
      const val = Number.isFinite(s) ? s : -1;
      sum += val;
      if (val < min) min = val;
      count += 1;
    }
  }
  if (count === 0) return { avg: -1, min: -1 };
  return { avg: sum / count, min };
}

function sortByRepresentative(faces: ClusteredFace[]): ClusteredFace[] {
  if (faces.length <= 1) return faces;
  const scored = faces.map((f, i) => {
    let sum = 0;
    for (let j = 0; j < faces.length; j += 1) {
      if (i === j) continue;
      const s = cosineSimilarity(f.embedding.vector, faces[j].embedding.vector);
      sum += Number.isFinite(s) ? s : 0;
    }
    return { face: f, avg: sum / (faces.length - 1) };
  });
  scored.sort((a, b) => b.avg - a.avg);
  return scored.map((entry) => ({
    ...entry.face,
    similarityToGroup: entry.avg,
  }));
}

// Умная группировка лиц из пакета фото:
// 1) дедупликация внутри пакета,
// 2) привязка к существующим преподавателям в БД,
// 3) агломеративная кластеризация оставшихся (average-linkage с защитой от цепочек),
// 4) уточнение мостов (подтягивание пограничных ракурсов к совпавшим карточкам и проверка центроида),
// 5) упорядочивание (без дублей, по сходству / по лучшему представителю кластера).
export function clusterBatchFaces(
  items: readonly ExtractedFaceItem[],
  refs: readonly Reference[],
  teachers: readonly ExistingTeacherMeta[],
  threshold: number,
  options?: { targetTeacherId?: string }
): BatchClusterResult {
  const clusterThreshold = Math.max(threshold, 0.42);
  const minLinkFloor = Math.max(0.28, clusterThreshold - 0.1);
  const highConfidence = Math.max(threshold + 0.12, 0.52);
  const ambiguousMargin = 0.05;
  const nearMatchFloor = Math.max(0.28, threshold - 0.1);
  const dbDuplicateSim = 0.992;
  const batchDuplicateSim = 0.995;

  const teacherMap = new Map(teachers.map((t) => [t.id, t]));
  const refsByTeacher = new Map<string, Reference[]>();
  for (const r of refs) {
    if (!isValidVector(r.vector)) continue;
    const list = refsByTeacher.get(r.teacherId);
    if (list) list.push(r);
    else refsByTeacher.set(r.teacherId, [r]);
  }
  const imagesByTeacher = new Map<string, Set<string>>();
  for (const t of teachers) {
    if (t.existingImages && t.existingImages.length > 0) {
      imagesByTeacher.set(t.id, new Set(t.existingImages));
    }
  }

  // Дедупликация внутри пакета (одинаковый JPEG или почти идентичный вектор).
  const unique: ExtractedFaceItem[] = [];
  let batchDuplicatesSkipped = 0;
  for (const item of items) {
    if (!isValidVector(item.embedding.vector)) continue;
    const isDup = unique.some(
      (prev) =>
        prev.thumb === item.thumb ||
        cosineSimilarity(prev.embedding.vector, item.embedding.vector) >= batchDuplicateSim
    );
    if (isDup) batchDuplicatesSkipped += 1;
    else unique.push(item);
  }

  // Фаза 1: сопоставление с эталонами в БД.
  const matchedBuckets = new Map<string, ClusteredFace[]>();
  const phase1Seeds = new Map<string, ExtractedFaceItem[]>();
  const unmatched: { item: ExtractedFaceItem; nearMatch?: CandidateHint }[] = [];

  for (const item of unique) {
    const ranked = rankPhoto(item.embedding.vector, refs as Reference[]);
    const best = ranked[0];
    const second = ranked[1];

    if (best && best.similarity >= threshold) {
      const teacherRefs = refsByTeacher.get(best.teacherId) ?? [];
      const exactThumb = imagesByTeacher.get(best.teacherId)?.has(item.thumb) ?? false;
      const vecDup = teacherRefs.some(
        (r) => cosineSimilarity(item.embedding.vector, r.vector) >= dbDuplicateSim
      );
      const isAmbiguous = Boolean(second && best.similarity - second.similarity < ambiguousMargin);
      const lowConfidence = best.similarity < highConfidence || isAmbiguous;

      const cf: ClusteredFace = {
        ...item,
        similarityToGroup: best.similarity,
        lowConfidence,
        isDuplicateInDb: exactThumb || vecDup,
        secondCandidate: isAmbiguous && second ? second : undefined,
      };
      const bucket = matchedBuckets.get(best.teacherId);
      if (bucket) bucket.push(cf);
      else matchedBuckets.set(best.teacherId, [cf]);

      const seedList = phase1Seeds.get(best.teacherId);
      if (seedList) seedList.push(item);
      else phase1Seeds.set(best.teacherId, [item]);
    } else {
      const nearMatch = best && best.similarity >= nearMatchFloor ? best : undefined;
      unmatched.push({ item, nearMatch });
    }
  }

  // Фаза 2: агломеративная кластеризация оставшихся лиц (average-linkage + защита от цепочек).
  let clusters: { items: ExtractedFaceItem[]; nearMatches: CandidateHint[] }[] = unmatched.map(
    (entry) => ({
      items: [entry.item],
      nearMatches: entry.nearMatch ? [entry.nearMatch] : [],
    })
  );

  while (clusters.length > 1) {
    let bestI = -1;
    let bestJ = -1;
    let bestAvg = -Infinity;

    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        const stats = pairSimilarityStats(clusters[i].items, clusters[j].items);
        if (stats.avg >= clusterThreshold && stats.min >= minLinkFloor && stats.avg > bestAvg) {
          bestAvg = stats.avg;
          bestI = i;
          bestJ = j;
        }
      }
    }

    if (bestI < 0 || bestJ < 0) break;

    clusters[bestI] = {
      items: [...clusters[bestI].items, ...clusters[bestJ].items],
      nearMatches: [...clusters[bestI].nearMatches, ...clusters[bestJ].nearMatches],
    };
    clusters.splice(bestJ, 1);
  }

  // Фаза 3: уточнение мостов между неизвестными кластерами и БД / фазой 1.
  const remaining: UnknownGroup[] = [];
  let unknownCounter = 1;

  for (const cluster of clusters) {
    // 3a: проверяем связь с уже найденными в фазе 1 людьми (хорошо подтягивает сложные ракурсы).
    let bridgedTeacherId: string | null = null;
    let bestBridgeAvg = -Infinity;
    for (const [tid, seedItems] of phase1Seeds.entries()) {
      const stats = pairSimilarityStats(cluster.items, seedItems);
      if (stats.avg >= clusterThreshold && stats.min >= minLinkFloor && stats.avg > bestBridgeAvg) {
        bestBridgeAvg = stats.avg;
        bridgedTeacherId = tid;
      }
    }

    if (bridgedTeacherId) {
      const teacherRefs = refsByTeacher.get(bridgedTeacherId) ?? [];
      const bucket = matchedBuckets.get(bridgedTeacherId) ?? [];
      for (const item of cluster.items) {
        const ranked = rankPhoto(item.embedding.vector, teacherRefs);
        const sim = ranked[0]?.similarity ?? bestBridgeAvg;
        const exactThumb = imagesByTeacher.get(bridgedTeacherId)?.has(item.thumb) ?? false;
        const vecDup = teacherRefs.some(
          (r) => cosineSimilarity(item.embedding.vector, r.vector) >= dbDuplicateSim
        );
        bucket.push({
          ...item,
          similarityToGroup: sim,
          lowConfidence: true,
          isDuplicateInDb: exactThumb || vecDup,
        });
      }
      matchedBuckets.set(bridgedTeacherId, bucket);
      continue;
    }

    // 3b: для кластеров из 2+ фото проверяем усредненный центроид против всей БД.
    let clusterNearMatch: CandidateHint | undefined;
    if (cluster.items.length >= 2) {
      const centroid = computeCentroid(cluster.items.map((it) => it.embedding.vector));
      if (centroid.length > 0) {
        const [best, second] = rankPhoto(centroid, refs as Reference[]);
        if (best && best.similarity >= threshold + 0.03 && best.similarity - (second?.similarity ?? 0) >= 0.06) {
          const teacherRefs = refsByTeacher.get(best.teacherId) ?? [];
          const bucket = matchedBuckets.get(best.teacherId) ?? [];
          for (const item of cluster.items) {
            const ranked = rankPhoto(item.embedding.vector, teacherRefs);
            const sim = ranked[0]?.similarity ?? best.similarity;
            const exactThumb = imagesByTeacher.get(best.teacherId)?.has(item.thumb) ?? false;
            const vecDup = teacherRefs.some(
              (r) => cosineSimilarity(item.embedding.vector, r.vector) >= dbDuplicateSim
            );
            bucket.push({
              ...item,
              similarityToGroup: sim,
              lowConfidence: sim < highConfidence,
              isDuplicateInDb: exactThumb || vecDup,
            });
          }
          matchedBuckets.set(best.teacherId, bucket);
          continue;
        }
        if (best && best.similarity >= nearMatchFloor) {
          clusterNearMatch = best;
        }
      }
    }

    if (!clusterNearMatch && cluster.nearMatches.length > 0) {
      clusterNearMatch = cluster.nearMatches.reduce((acc, cur) =>
        cur.similarity > acc.similarity ? cur : acc
      );
    }

    const faces = sortByRepresentative(
      cluster.items.map((item) => ({
        ...item,
        similarityToGroup: 1,
        lowConfidence: false,
        isDuplicateInDb: false,
        nearMatch:
          cluster.items.length === 1 && clusterNearMatch ? clusterNearMatch : undefined,
      }))
    );

    remaining.push({
      id: `unk-${unknownCounter}`,
      faces,
      nearMatch: clusterNearMatch,
    });
    unknownCounter += 1;
  }

  // 3c: если загрузка запущена из карточки преподавателя без эталонов,
  // самый крупный неизвестный кластер сразу относим к нему (а совпавших с другими из БД оставляем отдельно).
  const targetAssignedIds = new Set<string>();
  const targetId = options?.targetTeacherId;
  if (
    targetId &&
    teacherMap.has(targetId) &&
    (refsByTeacher.get(targetId)?.length ?? 0) === 0 &&
    !matchedBuckets.has(targetId) &&
    remaining.length > 0
  ) {
    let bestIdx = 0;
    for (let i = 1; i < remaining.length; i += 1) {
      if (remaining[i].faces.length > remaining[bestIdx].faces.length) bestIdx = i;
    }
    const [picked] = remaining.splice(bestIdx, 1);
    matchedBuckets.set(targetId, picked.faces);
    targetAssignedIds.add(targetId);
  }

  // Фаза 4: сортировка и разбиение на группы.
  const matched: MatchedGroup[] = [];
  for (const [teacherId, faces] of matchedBuckets.entries()) {
    const sorted = [...faces].sort((a, b) => {
      if (a.isDuplicateInDb !== b.isDuplicateInDb) return a.isDuplicateInDb ? 1 : -1;
      return b.similarityToGroup - a.similarityToGroup;
    });
    const meta = teacherMap.get(teacherId);
    const availableSlots = Math.max(0, MAX_PHOTOS - (meta?.photosCount ?? 0));
    matched.push({
      teacherId,
      faces: sorted,
      availableSlots,
      assignedByTarget: targetAssignedIds.has(teacherId) ? true : undefined,
    });
  }
  matched.sort((a, b) => b.faces.length - a.faces.length);

  const unknownGroups = remaining
    .filter((g) => g.faces.length >= 2)
    .sort((a, b) => b.faces.length - a.faces.length);
  const unknownSingles = remaining.filter((g) => g.faces.length === 1);

  return {
    matched,
    unknownGroups,
    unknownSingles,
    batchDuplicatesSkipped,
  };
}

// Сходство выбранных лиц (через центроид) с каждым преподавателем в БД.
export function rankTeachersForFaces(
  faces: readonly ExtractedFaceItem[],
  refs: readonly Reference[],
  teacherIds: readonly string[]
): Map<string, number> {
  const result = new Map<string, number>();
  const centroid = computeCentroid(faces.map((f) => f.embedding.vector));
  if (centroid.length === 0) return result;
  const allowed = new Set(teacherIds);
  const ranked = rankPhoto(centroid, refs as Reference[]);
  for (const r of ranked) {
    if (allowed.has(r.teacherId)) result.set(r.teacherId, r.similarity);
  }
  return result;
}

// Ранжирует другие неизвестные группы/одиночные фото по среднему сходству для вкладки «Объединить».
export function rankOtherUnknownsForFaces(
  faces: readonly ExtractedFaceItem[],
  others: readonly { id: string; faces: readonly ExtractedFaceItem[] }[]
): { id: string; similarity: number }[] {
  if (faces.length === 0) return others.map((o) => ({ id: o.id, similarity: 0 }));
  return others
    .map((other) => ({
      id: other.id,
      similarity: pairSimilarityStats(faces, other.faces).avg,
    }))
    .sort((a, b) => b.similarity - a.similarity);
}

// Частые непустые названия кафедр для быстрого выбора чипами.
export function collectTopDepartments(
  teachers: readonly { department: string }[],
  limit = 6
): string[] {
  const counts = new Map<string, number>();
  const canonical = new Map<string, string>();
  for (const t of teachers) {
    const clean = t.department.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!canonical.has(key)) canonical.set(key, clean);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key]) => canonical.get(key) as string);
}
