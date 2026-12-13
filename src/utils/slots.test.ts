// Тесты логики ячеек (jest).
import { countFilled, firstFreeFrom, visibleCellCount } from './slots';

const empty = (n: number): (string | null)[] => Array.from({ length: n }, () => null);

describe('firstFreeFrom', () => {
  it('выбирает именно ту ячейку, на которую нажали, если она свободна', () => {
    const slots = empty(6);
    slots[0] = 'A';
    expect(firstFreeFrom(slots, 3)).toBe(3);
  });

  it('если нажатая ячейка занята, идёт к следующей свободной', () => {
    const slots = ['A', 'B', null, null];
    expect(firstFreeFrom(slots, 0)).toBe(2);
  });

  it('идёт по кругу и находит свободную ячейку перед нажатой', () => {
    const slots = [null, 'B', 'C'];
    expect(firstFreeFrom(slots, 1)).toBe(0);
  });

  it('возвращает -1, если всё занято', () => {
    expect(firstFreeFrom(['A', 'B'], 0)).toBe(-1);
  });

  it('несколько фото подряд заполняют свободные ячейки и не затирают существующие', () => {
    const slots = empty(6);
    slots[0] = 'A';
    let cursor = 2; // нажали на ячейку 2
    const placed: number[] = [];
    for (const photo of ['X', 'Y', 'Z']) {
      const slot = firstFreeFrom(slots, cursor);
      expect(slot).toBeGreaterThanOrEqual(0);
      slots[slot] = photo;
      placed.push(slot);
      cursor = slot + 1;
    }
    expect(placed).toEqual([2, 3, 4]);
    expect(slots[0]).toBe('A');
    expect(countFilled(slots)).toBe(4);
  });
});

describe('visibleCellCount', () => {
  it('показывает минимум 4 ячейки', () => {
    expect(visibleCellCount(empty(12))).toBe(4);
  });

  it('добавляет одну пустую после последней занятой', () => {
    const slots = empty(12);
    slots[5] = 'A';
    expect(visibleCellCount(slots)).toBe(7);
  });

  it('не превышает размер массива', () => {
    const slots = empty(12);
    slots[11] = 'A';
    expect(visibleCellCount(slots)).toBe(12);
  });
});
