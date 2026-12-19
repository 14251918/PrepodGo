import { enrollmentThreshold, galleryWarning, livePhotoMatch, rankPhoto } from './photoEnrollmentPolicy';

const refs = [
  { teacherId: 'a', vector: [1, 0, 0] },
  { teacherId: 'a', vector: [0.95, 0.1, 0] },
  { teacherId: 'b', vector: [0, 1, 0] },
];

test('отдельный порог не опускается ниже порога распознавания', () => {
  expect(enrollmentThreshold(0.4, 0.6)).toBe(0.6);
  expect(enrollmentThreshold(0.7, 0.6)).toBe(0.7);
});
test('галерея принимает совпадение с выбранным человеком', () => {
  expect(galleryWarning([1, 0, 0], refs, 'a', 0.4)).toBeNull();
});
test('новый человек без совпадений в базе не вызывает предупреждения', () => {
  expect(galleryWarning([0, 0, 1], refs, undefined, 0.4)).toBeNull();
  expect(galleryWarning([0, 0, 1], refs, 'new-empty', 0.4)).toBeNull();
});
test('существующий человек с эталонами предупреждает при низком сходстве с собой', () => {
  expect(galleryWarning([0, 0, 1], refs, 'a', 0.4)?.kind).toBe('low');
});
test('галерея предупреждает о другой карточке', () => {
  expect(galleryWarning([0, 1, 0], refs, 'a', 0.4)?.kind).toBe('other');
  expect(galleryWarning([0, 1, 0], refs, undefined, 0.4)?.kind).toBe('other');
});
test('при отсутствии эталонов первое фото принимается без предупреждения', () => {
  expect(galleryWarning([1, 0, 0], [], 'a', 0.4)).toBeNull();
  expect(galleryWarning([1, 0, 0], [], undefined, 0.4)).toBeNull();
});
test('проверяется сохраняемый вектор, а не только решение трека', () => {
  expect(livePhotoMatch([1, 0, 0], refs, 'a', 0.6)?.teacherId).toBe('a');
  expect(livePhotoMatch([0, 1, 0], refs, 'a', 0.6)).toBeNull();
  expect(livePhotoMatch([0, 0, 1], refs, 'a', 0.6)).toBeNull();
});
test('неоднозначное совпадение между людьми запрещает добавление', () => {
  expect(livePhotoMatch([1, 1, 0], [{ teacherId: 'a', vector: [1, 0, 0] }, refs[2]], 'a', 0.6)).toBeNull();
});
test('несколько фото одного человека не считаются разными кандидатами', () => {
  expect(rankPhoto([1, 0, 0], refs)).toHaveLength(2);
});
test('поврежденные эталоны не участвуют в сравнении', () => {
  expect(rankPhoto([1, 0, 0], [{ teacherId: 'a', vector: [1] }, { teacherId: 'b', vector: [NaN, 1, 0] }, { teacherId: 'c', vector: [0, 0, 0] }])).toEqual([]);
});
