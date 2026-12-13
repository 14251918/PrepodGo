import { ZOOM_PRESETS, activePreset, clampZoom, formatZoom, pinchZoom } from './zoomMath';

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

describe('pinchZoom', () => {
  it('пальцы не двигались: зум прежний', () => {
    expect(near(pinchZoom(2, 100, 100), 2)).toBe(true);
  });
  it('пальцы раздвинули: зум растёт, сведи: падает', () => {
    expect(pinchZoom(1, 100, 150) > 1).toBe(true);
    expect(pinchZoom(2, 100, 60) < 2).toBe(true);
  });
  it('чувствительность 1 даёт пропорциональное изменение', () => {
    expect(near(pinchZoom(1, 100, 200, 1), 2)).toBe(true);
  });
  it('повышенная чувствительность отзывчивее пропорциональной', () => {
    expect(pinchZoom(1, 100, 200) > pinchZoom(1, 100, 200, 1)).toBe(true);
  });
  it('нулевая или нечисловая длина не ломает расчёт', () => {
    expect(pinchZoom(3, 0, 100)).toBe(3);
    expect(pinchZoom(3, 100, 0)).toBe(3);
  });
});

describe('clampZoom', () => {
  it('ограничивает сверху и снизу', () => {
    expect(clampZoom(10, 1, 5)).toBe(5);
    expect(clampZoom(0.2, 1, 5)).toBe(1);
    expect(clampZoom(3, 1, 5)).toBe(3);
  });
});

describe('activePreset', () => {
  it('выбирает ближайшую кнопку', () => {
    expect(activePreset(1.1, ZOOM_PRESETS, [true, true, true])).toBe(0);
    expect(activePreset(2.4, ZOOM_PRESETS, [true, true, true])).toBe(1);
    expect(activePreset(4.5, ZOOM_PRESETS, [true, true, true])).toBe(2);
  });
  it('пропускает недоступные кнопки', () => {
    expect(activePreset(4.5, ZOOM_PRESETS, [true, true, false])).toBe(1);
  });
  it('если доступных нет, возвращает -1', () => {
    expect(activePreset(1, ZOOM_PRESETS, [false, false, false])).toBe(-1);
  });
});

describe('formatZoom', () => {
  it('целые без десятичных, остальные с одним знаком', () => {
    expect(formatZoom(1)).toBe('×1');
    expect(formatZoom(2.04)).toBe('×2');
    expect(formatZoom(2.26)).toBe('×2.3');
  });
});
