import { cosine, haveSharedVectors, splitBySharedVectors } from './sharedVectors';

describe('haveSharedVectors', () => {
  it('одинаковые векторы у двух лиц: общий вектор', () => {
    expect(haveSharedVectors([[1, 2, 3], [1, 2, 3]])).toBe(true);
  });
  it('одинаковое направление, разная длина: тоже общий вектор', () => {
    expect(haveSharedVectors([[1, 2, 3], [2, 4, 6]])).toBe(true);
  });
  it('разные лица: общего вектора нет', () => {
    expect(haveSharedVectors([[1, 0, 0], [0, 1, 0]])).toBe(false);
  });
  it('похожие, но разные векторы не считаются общим', () => {
    expect(haveSharedVectors([[1, 0.2, 0], [1, 0.4, 0]])).toBe(false);
  });
  it('одно лицо или пусто: общего вектора нет', () => {
    expect(haveSharedVectors([[1, 2, 3]])).toBe(false);
    expect(haveSharedVectors([])).toBe(false);
  });
  it('отсутствующие и пустые векторы пропускаются', () => {
    expect(haveSharedVectors([null, [1, 2, 3], null])).toBe(false);
    expect(haveSharedVectors([null, [1, 2, 3], [1, 2, 3]])).toBe(true);
    expect(haveSharedVectors([[], []])).toBe(false);
  });
  it('три лица, два из них с общим вектором', () => {
    expect(haveSharedVectors([[1, 0, 0], [0, 1, 0], [0, 1, 0]])).toBe(true);
  });
});

describe('splitBySharedVectors', () => {
  it('отделяет уникальные векторы от общих', () => {
    const items = [
      { key: 'a', vector: [1, 0, 0] },
      { key: 'b', vector: [0, 1, 0] },
      { key: 'c', vector: [0, 1, 0] },
    ];
    const res = splitBySharedVectors(items);
    expect(res.unique.map((x) => x.key)).toEqual(['a']);
    expect(res.shared.map((x) => x.key)).toEqual(['b', 'c']);
    expect(res.representative).toEqual([0, 1, 0]);
  });
});

describe('cosine', () => {
  it('нулевой вектор даёт 0', () => {
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});
