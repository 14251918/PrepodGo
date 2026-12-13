// Тесты логики «кто это» по потоку кадров (jest).
import { StreamMatcher, buildConfig, normalize } from './StreamMatcher';

function make(threshold = 0.55) {
  const m = new StreamMatcher(() => buildConfig(threshold));
  m.setReferences([
    { teacherId: 'A', vector: [1, 0, 0] },
    { teacherId: 'B', vector: [0, 1, 0] },
  ]);
  return m;
}

const nearA = [0.9, 0.1, 0];
const nearB = [0.1, 0.9, 0];
const between = [1, 1, 0];
const far = [0, 0, 1];

function feed(m: StreamMatcher, key: string, v: number[], times: number, t0 = 0) {
  for (let i = 0; i < times; i += 1) m.observe(key, v, t0 + i * 100);
}

describe('normalize', () => {
  it('приводит к единичной длине', () => {
    const v = normalize([3, 4]);
    expect(Math.round(Math.hypot(v[0], v[1]) * 1000)).toBe(1000);
  });
  it('нулевой вектор даёт пустой массив', () => {
    expect(normalize([0, 0, 0]).length).toBe(0);
  });
});

describe('StreamMatcher', () => {
  it('до minFrames отвечает «определяю»', () => {
    const m = make();
    feed(m, 't1', nearA, 2);
    expect(m.decision('t1').status).toBe('pending');
  });

  it('узнаёт человека после нескольких кадров', () => {
    const m = make();
    feed(m, 't1', nearA, 3);
    const d = m.decision('t1');
    expect(d.status).toBe('match');
    if (d.status === 'match') expect(d.teacherId).toBe('A');
  });

  it('сходство ниже порога даёт «неизвестно»', () => {
    const m = make(0.55);
    feed(m, 't1', far, 4);
    expect(m.decision('t1').status).toBe('unknown');
  });

  it('если два человека одинаково похожи, это «неизвестно»', () => {
    const m = make(0.5);
    feed(m, 't1', between, 4);
    expect(m.decision('t1').status).toBe('unknown');
  });

  it('единичные шумные кадры не меняют ответ', () => {
    const m = make();
    feed(m, 't1', nearA, 4);
    m.observe('t1', nearB, 400);
    const d = m.decision('t1');
    expect(d.status).toBe('match');
    if (d.status === 'match') expect(d.teacherId).toBe('A');
  });

  it('разные лица считаются отдельно', () => {
    const m = make();
    feed(m, 't1', nearA, 3);
    feed(m, 't2', nearB, 3);
    const a = m.decision('t1');
    const b = m.decision('t2');
    expect(a.status === 'match' && a.teacherId === 'A').toBe(true);
    expect(b.status === 'match' && b.teacherId === 'B').toBe(true);
  });

  it('окно ограничено: старые кадры вытесняются', () => {
    const m = make();
    feed(m, 't1', nearA, 6);
    feed(m, 't1', nearB, 6, 1000);
    const d = m.decision('t1');
    expect(d.status === 'match' && d.teacherId === 'B').toBe(true);
  });

  it('prune забывает лица, которых давно нет', () => {
    const m = make();
    feed(m, 't1', nearA, 3, 0);
    m.prune(10000);
    expect(m.decision('t1').status).toBe('pending');
  });

  it('без эталонов всегда «определяю»', () => {
    const m = new StreamMatcher(() => buildConfig(0.55));
    m.observe('t1', nearA, 0);
    expect(m.hasReferences()).toBe(false);
    expect(m.decision('t1').status).toBe('pending');
  });

  it('один эталонный человек: разрыв считается от нуля', () => {
    const m = new StreamMatcher(() => buildConfig(0.55));
    m.setReferences([{ teacherId: 'A', vector: [1, 0, 0] }]);
    feed(m, 't1', nearA, 3);
    expect(m.decision('t1').status).toBe('match');
  });

  it('порог берётся из настроек на лету', () => {
    let threshold = 0.99;
    const m = new StreamMatcher(() => buildConfig(threshold));
    m.setReferences([{ teacherId: 'A', vector: [1, 0, 0] }]);
    feed(m, 't1', [0.8, 0.6, 0], 4);
    expect(m.decision('t1').status).toBe('unknown');
    threshold = 0.5;
    m.clearTracks();
    feed(m, 't1', [0.8, 0.6, 0], 4);
    expect(m.decision('t1').status).toBe('match');
  });

  it('усреднение векторов по окну спасает при шумных кадрах на границе порога', () => {
    const m = make(0.6);
    // Каждый отдельный кадр даёт ~0.58 к A (ниже порога 0.60), но шум ортогонален и гасится при усреднении.
    m.observe('t1', [0.58, 0, 0.81], 0);
    m.observe('t1', [0.58, 0, -0.81], 100);
    m.observe('t1', [0.58, 0, 0.81], 200);
    m.observe('t1', [0.58, 0, -0.81], 300);
    const d = m.decision('t1');
    expect(d.status).toBe('match');
    if (d.status === 'match') {
      expect(d.teacherId).toBe('A');
      expect(d.similarity).toBeGreaterThan(0.95);
    }
  });
});

describe('StreamMatcher.candidates', () => {
  it('отдаёт людей по убыванию среднего сходства', () => {
    const m = make();
    feed(m, 't1', nearA, 4);
    const c = m.candidates('t1', 3);
    expect(c.length).toBe(2);
    expect(c[0].teacherId).toBe('A');
    expect(c[1].teacherId).toBe('B');
    expect(c[0].similarity > c[1].similarity).toBe(true);
  });

  it('учитывает limit', () => {
    const m = make();
    feed(m, 't1', nearA, 4);
    expect(m.candidates('t1', 1).length).toBe(1);
  });

  it('для неизвестного лица список пустой', () => {
    const m = make();
    expect(m.candidates('nobody').length).toBe(0);
  });

  it('кандидаты есть и у «неизвестного» лица', () => {
    const m = make(0.999);
    feed(m, 't1', nearA, 4);
    expect(m.decision('t1').status).toBe('unknown');
    expect(m.candidates('t1', 3)[0].teacherId).toBe('A');
  });
});

describe('StreamMatcher.touch', () => {
  it('удерживает лицо, пока его «касаются», хотя новых кадров нет', () => {
    const m = make();
    feed(m, 't1', nearA, 4, 0); // последний кадр в момент 300
    m.touch('t1', 1000);
    m.prune(2000); // с момента касания прошло меньше 1500 мс
    expect(m.decision('t1').status).toBe('match');
  });

  it('без касания то же лицо забывается', () => {
    const m = make();
    feed(m, 't1', nearA, 4, 0);
    m.prune(2000);
    expect(m.decision('t1').status).toBe('pending');
  });

  it('касание неизвестного лица ничего не создаёт', () => {
    const m = make();
    m.touch('nobody', 0);
    expect(m.decision('nobody').status).toBe('pending');
  });
});

