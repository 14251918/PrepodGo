import { safeSquareAround } from './FaceDetector';
import {
  clusterBatchFaces,
  collectTopDepartments,
  rankOtherUnknownsForFaces,
  rankTeachersForFaces,
  type ExtractedFaceItem,
} from './photoClustering';

const MODEL = 'arcface-w600k-mbf-v1';

function makeVec(...components: number[]): number[] {
  const len = Math.sqrt(components.reduce((s, x) => s + x * x, 0));
  return len === 0 ? components : components.map((x) => x / len);
}

function makeItem(id: string, vector: number[], thumb = id, sourceIndex = 0, faceIndex = 0): ExtractedFaceItem {
  return {
    id,
    sourceIndex,
    faceIndex,
    thumb,
    embedding: { vector, modelVersion: MODEL },
  };
}

test('смешанный пакет: совпавшие в БД, новая группа и одиночные неизвестные', () => {
  const refs = [
    { teacherId: 't1', vector: makeVec(1, 0, 0, 0) },
    { teacherId: 't2', vector: makeVec(0, 1, 0, 0) },
  ];
  const teachers = [
    { id: 't1', photosCount: 2 },
    { id: 't2', photosCount: 11 },
  ];

  const items = [
    makeItem('a1', makeVec(0.95, 0.05, 0.2, 0.1)),
    makeItem('a2', makeVec(0.82, 0.1, 0.45, 0.3)),
    makeItem('u1', makeVec(0, 0, 1, 0)),
    makeItem('u2', makeVec(0, 0, 0.92, 0.35)),
    makeItem('s1', makeVec(0, 0, 0, 1)),
  ];

  const res = clusterBatchFaces(items, refs, teachers, 0.4);
  expect(res.matched).toHaveLength(1);
  expect(res.matched[0].teacherId).toBe('t1');
  expect(res.matched[0].availableSlots).toBe(10);
  expect(res.matched[0].faces.map((f) => f.id)).toEqual(['a1', 'a2']);

  expect(res.unknownGroups).toHaveLength(1);
  expect(res.unknownGroups[0].faces.map((f) => f.id).sort()).toEqual(['u1', 'u2']);

  expect(res.unknownSingles).toHaveLength(1);
  expect(res.unknownSingles[0].faces[0].id).toBe('s1');
});

test('обнаруживает дубликат в БД, неоднозначное совпадение и дубликат внутри пакета', () => {
  const refs = [
    { teacherId: 't1', vector: makeVec(1, 0, 0) },
    { teacherId: 't2', vector: makeVec(0.8, 0.6, 0) },
  ];
  const teachers = [
    { id: 't1', photosCount: 1, existingImages: ['same-thumb'] },
    { id: 't2', photosCount: 1 },
  ];

  const items = [
    makeItem('dup-db', makeVec(0.999, 0.01, 0), 'same-thumb'),
    makeItem('dup-batch', makeVec(0.999, 0.01, 0), 'same-thumb'),
    makeItem('ambig', makeVec(0.93, 0.26, 0.25), 'ambig-thumb'),
  ];

  const res = clusterBatchFaces(items, refs, teachers, 0.4);
  expect(res.batchDuplicatesSkipped).toBe(1);
  expect(res.matched).toHaveLength(1);
  const faces = res.matched[0].faces;
  expect(faces[0].id).toBe('ambig');
  expect(faces[0].isDuplicateInDb).toBe(false);
  expect(faces[0].lowConfidence).toBe(true);
  expect(faces[0].secondCandidate?.teacherId).toBe('t2');
  expect(faces[1].id).toBe('dup-db');
  expect(faces[1].isDuplicateInDb).toBe(true);
});

test('защита от цепочек: A~B и B~C, но A почти не похож на C не склеиваются в один кластер', () => {
  // Углы подобраны так, что cos(A, B) ~ 0.48, cos(B, C) ~ 0.48, cos(A, C) ~ 0.0.
  const vecA = makeVec(1, 0, 0);
  const vecB = makeVec(0.48, 0.48, Math.sqrt(1 - 0.48 * 0.48 - 0.48 * 0.48));
  const vecC = makeVec(0, 1, 0);

  const res = clusterBatchFaces(
    [makeItem('A', vecA), makeItem('B', vecB), makeItem('C', vecC)],
    [],
    [],
    0.4
  );

  // Должно остаться 2 группы (пара + одиночное), но никак не все 3 вместе.
  const totalClusters = res.unknownGroups.length + res.unknownSingles.length;
  expect(totalClusters).toBe(2);
  expect(res.unknownGroups[0].faces).toHaveLength(2);
  expect(res.unknownSingles).toHaveLength(1);
});

test('фаза 3: пограничный снимок подтягивается к совпавшему в БД преподавателю через фазу 1', () => {
  const refs = [{ teacherId: 't1', vector: makeVec(1, 0, 0, 0) }];
  const teachers = [{ id: 't1', photosCount: 1 }];
  // seed имеет высокое сходство с БД (0.85).
  // border имеет сходство с БД ~0.35 (ниже порога 0.4), но с seed ~0.72.
  const seed = makeVec(0.85, 0.527, 0, 0);
  const border = makeVec(0.35, 0.937, 0, 0);

  const res = clusterBatchFaces([makeItem('seed', seed), makeItem('border', border)], refs, teachers, 0.4);
  expect(res.matched).toHaveLength(1);
  expect(res.matched[0].faces.map((f) => f.id)).toEqual(['seed', 'border']);
  expect(res.matched[0].faces.find((f) => f.id === 'border')?.lowConfidence).toBe(true);
  expect(res.unknownGroups).toHaveLength(0);
  expect(res.unknownSingles).toHaveLength(0);
});

test('фаза 3: центроид группы из 2+ фото находит преподавателя или дает подсказку', () => {
  const refs = [{ teacherId: 't1', vector: makeVec(1, 0, 0, 0) }];
  const teachers = [{ id: 't1', photosCount: 0 }];
  // Каждое фото отдельно чуть ниже 0.42 (0.40), но их центроид дает ~0.50 (> 0.42 + 0.03).
  const f1 = makeVec(0.4, 0.6, 0, 0);
  const f2 = makeVec(0.4, -0.6, 0, 0);
  const resMatch = clusterBatchFaces([makeItem('f1', f1), makeItem('f2', f2)], refs, teachers, 0.42);
  expect(resMatch.matched).toHaveLength(1);
  expect(resMatch.matched[0].teacherId).toBe('t1');

  // Подсказка nearMatch для одиночного фото в диапазоне [threshold - 0.1, threshold).
  const resHint = clusterBatchFaces([makeItem('h1', makeVec(0.35, 0.93, 0, 0))], refs, teachers, 0.4);
  expect(resHint.matched).toHaveLength(0);
  expect(resHint.unknownSingles).toHaveLength(1);
  expect(resHint.unknownSingles[0].nearMatch?.teacherId).toBe('t1');
});

test('targetTeacherId без эталонов забирает самый крупный неизвестный кластер, но не чужие совпадения', () => {
  const refs = [{ teacherId: 'other', vector: makeVec(0, 1, 0, 0) }];
  const teachers = [
    { id: 'target', photosCount: 0 },
    { id: 'other', photosCount: 2 },
  ];
  const items = [
    makeItem('o1', makeVec(0, 0.98, 0.05, 0)),
    makeItem('n1', makeVec(1, 0, 0, 0)),
    makeItem('n2', makeVec(0.95, 0, 0.1, 0)),
    makeItem('x1', makeVec(0, 0, 0, 1)),
  ];

  const res = clusterBatchFaces(items, refs, teachers, 0.4, { targetTeacherId: 'target' });
  const targetGroup = res.matched.find((m) => m.teacherId === 'target');
  const otherGroup = res.matched.find((m) => m.teacherId === 'other');
  expect(targetGroup?.assignedByTarget).toBe(true);
  expect(targetGroup?.faces.map((f) => f.id).sort()).toEqual(['n1', 'n2']);
  expect(otherGroup?.faces.map((f) => f.id)).toEqual(['o1']);
  expect(res.unknownSingles.map((s) => s.faces[0].id)).toEqual(['x1']);
});

test('ранжирование преподавателей и других неизвестных групп работает корректно', () => {
  const refs = [
    { teacherId: 't1', vector: makeVec(1, 0, 0) },
    { teacherId: 't2', vector: makeVec(0, 1, 0) },
  ];
  const scores = rankTeachersForFaces([makeItem('f', makeVec(0.8, 0.2, 0))], refs, ['t1', 't2']);
  expect(scores.get('t1')!).toBeGreaterThan(scores.get('t2')!);

  const rankedOthers = rankOtherUnknownsForFaces(
    [makeItem('f', makeVec(1, 0, 0))],
    [
      { id: 'far', faces: [makeItem('a', makeVec(0, 1, 0))] },
      { id: 'close', faces: [makeItem('b', makeVec(0.9, 0.1, 0))] },
    ]
  );
  expect(rankedOthers[0].id).toBe('close');
});

test('safeSquareAround сжимает отступ, если рядом другое лицо', () => {
  const face = { x: 100, y: 100, w: 100, h: 100 };
  const closeNeighbor = { x: 170, y: 100, w: 100, h: 100 };
  const farNeighbor = { x: 400, y: 100, w: 100, h: 100 };

  const tight = safeSquareAround(face, [closeNeighbor], 600, 600, 1.5);
  const wide = safeSquareAround(face, [farNeighbor], 600, 600, 1.5);
  expect(tight.size).toBeLessThan(wide.size);
  expect(tight.size).toBe(120);
  expect(wide.size).toBe(150);
});

test('collectTopDepartments сортирует кафедры по частоте без дублей регистров', () => {
  const deps = collectTopDepartments([
    { department: 'Математика' },
    { department: 'Физика' },
    { department: 'математика ' },
    { department: '' },
    { department: 'Информатика' },
    { department: 'Физика' },
    { department: 'Физика' },
  ]);
  expect(deps).toEqual(['Физика', 'Математика', 'Информатика']);
});
