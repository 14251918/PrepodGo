import { coverMapping } from './coverMapping';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe('coverMapping', () => {
  it('высокое окно: кадр по высоте точно, по ширине обрезается поровну с двух сторон', () => {
    const m = coverMapping(380, 700, 0.75);
    expect(near(m.dispH, 700)).toBe(true);
    expect(near(m.dispW, 525)).toBe(true);
    expect(near(m.offX, 72.5)).toBe(true);
    expect(m.offY).toBe(0);
  });

  it('широкое окно: кадр по ширине точно, по высоте обрезается', () => {
    const m = coverMapping(700, 380, 0.75);
    expect(near(m.dispW, 700)).toBe(true);
    expect(near(m.dispH, 700 / 0.75)).toBe(true);
    expect(m.offX).toBe(0);
    expect(near(m.offY, (700 / 0.75 - 380) / 2)).toBe(true);
  });

  it('окно с тем же соотношением сторон: без обрезки', () => {
    const m = coverMapping(300, 400, 0.75);
    expect(near(m.dispW, 300)).toBe(true);
    expect(near(m.dispH, 400)).toBe(true);
    expect(m.offX).toBe(0);
    expect(m.offY).toBe(0);
  });

  it('центр кадра остаётся в центре окна', () => {
    const m = coverMapping(380, 700, 0.75);
    expect(near(m.dispW / 2 - m.offX, 380 / 2)).toBe(true);
  });

  it('нулевое окно не ломает расчёт', () => {
    const m = coverMapping(0, 0, 0.75);
    expect(m.offX).toBe(0);
    expect(m.dispW).toBe(1);
  });
});
