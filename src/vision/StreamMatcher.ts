// Решение «кто это» по потоку кадров. Вектор лица на каждом кадре сравнивается с эталонами,
// а итог по человеку складывается из нескольких последних кадров одного и того же лица
// (лицо узнаётся по trackingId детектора). Дополнительно усредняется L2-вектор по окну трека,
// чтобы подавлять шум и смаз отдельных кадров камеры. Чистая логика: проверяется тестами.

export type Reference = { teacherId: string; vector: number[] };

export type MatcherConfig = {
  threshold: number; // минимальное косинусное сходство с эталоном
  margin: number; // насколько лучший кандидат должен быть выше второго
  windowSize: number; // сколько последних кадров учитывать
  minFrames: number; // пока кадров меньше, ответ «определяю»
  minShare: number; // доля кадров окна, которые должны назвать одного и того же человека
  trackTtlMs: number; // через сколько лицо без новых кадров забывается
  fastTrackBonus?: number; // запас сверх порога для уверенного решения по усреднённому вектору
};

// Параметры под ArcFace w600k_mbf (512d): у чужих сходство обычно <0.25, поэтому отрыва 0.06
// достаточно, чтобы отсекать сомнительных двойников, не теряя верные срабатывания в тени.
export const DEFAULT_MATCHER_CONFIG = {
  margin: 0.06,
  windowSize: 6,
  minFrames: 3,
  minShare: 0.6,
  trackTtlMs: 1500,
  fastTrackBonus: 0.08,
};

export function buildConfig(threshold: number): MatcherConfig {
  return { ...DEFAULT_MATCHER_CONFIG, threshold };
}

export type TrackDecision =
  | { status: 'pending'; similarity: number; frames: number }
  | { status: 'match'; teacherId: string; similarity: number; frames: number }
  | { status: 'unknown'; similarity: number; frames: number };

// sims — сходство кадра с каждым человеком (порядок как в teacherIds), нужно для списка кандидатов.
// vec — нормализованный вектор кадра для вычисления усреднённого прототипа трека.
type FrameVote = {
  teacherId: string | null;
  topId: string | null;
  best: number;
  sims: Float64Array;
  vec: number[];
};
type StoredRef = { ti: number; vector: number[] };
export type Candidate = { teacherId: string; similarity: number };
type Track = { votes: FrameVote[]; lastSeen: number };

// Приводит вектор к единичной длине. Пустой или нулевой вектор даёт пустой массив.
export function normalize(v: number[]): number[] {
  let s = 0;
  for (let i = 0; i < v.length; i += 1) s += v[i] * v[i];
  const n = Math.sqrt(s);
  if (!Number.isFinite(n) || n === 0) return [];
  return v.map((x) => x / n);
}

function dot(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i += 1) s += a[i] * b[i];
  return s;
}

export class StreamMatcher {
  private getConfig: () => MatcherConfig;
  private refs: StoredRef[] = [];
  private teacherIds: string[] = [];
  private tracks: Map<string, Track> = new Map();

  constructor(getConfig: () => MatcherConfig) {
    this.getConfig = getConfig;
  }

  // Эталоны хранятся в нормализованном виде. Смена эталонов сбрасывает накопленные кадры.
  setReferences(refs: Reference[]): void {
    this.refs = [];
    this.teacherIds = [];
    const index = new Map<string, number>();
    for (const r of refs) {
      const v = normalize(r.vector);
      if (v.length === 0) continue;
      let ti = index.get(r.teacherId);
      if (ti === undefined) {
        ti = this.teacherIds.length;
        index.set(r.teacherId, ti);
        this.teacherIds.push(r.teacherId);
      }
      this.refs.push({ ti, vector: v });
    }
    this.tracks.clear();
  }

  hasReferences(): boolean {
    return this.refs.length > 0;
  }

  clearTracks(): void {
    this.tracks.clear();
  }

  private scoreVector(q: number[]): {
    sims: Float64Array;
    bestId: string | null;
    best: number;
    second: number;
  } {
    const sims = new Float64Array(this.teacherIds.length).fill(-2);
    for (const r of this.refs) {
      const s = dot(q, r.vector);
      if (s > sims[r.ti]) sims[r.ti] = s;
    }

    let bestIdx = -1;
    let best = Number.NEGATIVE_INFINITY;
    let second = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < sims.length; i += 1) {
      const s = sims[i];
      if (s > best) {
        second = best;
        best = s;
        bestIdx = i;
      } else if (s > second) {
        second = s;
      }
    }
    const bestId = bestIdx >= 0 ? this.teacherIds[bestIdx] : null;
    const secondSim = Number.isFinite(second) ? second : 0;
    return { sims, bestId, best, second: secondSim };
  }

  // Добавляет кадр: key — идентификатор лица (trackingId), vector — вектор с этого кадра.
  observe(key: string, vector: number[], now: number): void {
    const cfg = this.getConfig();
    const q = normalize(vector);
    if (q.length === 0 || this.refs.length === 0) return;

    const { sims, bestId, best, second } = this.scoreVector(q);
    const confident = bestId !== null && best >= cfg.threshold && best - second >= cfg.margin;

    let track = this.tracks.get(key);
    if (!track) {
      track = { votes: [], lastSeen: now };
      this.tracks.set(key, track);
    }
    track.lastSeen = now;
    track.votes.push({
      teacherId: confident ? bestId : null,
      topId: bestId,
      best,
      sims,
      vec: q,
    });
    while (track.votes.length > cfg.windowSize) track.votes.shift();
  }

  decision(key: string): TrackDecision {
    const cfg = this.getConfig();
    const track = this.tracks.get(key);
    if (!track || track.votes.length === 0) return { status: 'pending', similarity: 0, frames: 0 };

    const votes = track.votes;
    const n = votes.length;
    const meanBest = votes.reduce((s, v) => s + v.best, 0) / n;
    if (n < cfg.minFrames) return { status: 'pending', similarity: meanBest, frames: n };

    // 1. Голосование по отдельным кадрам окна.
    const counts = new Map<string, { n: number; sum: number }>();
    const topCounts = new Map<string, number>();
    for (const v of votes) {
      if (v.topId !== null) {
        topCounts.set(v.topId, (topCounts.get(v.topId) ?? 0) + 1);
      }
      if (v.teacherId === null) continue;
      const c = counts.get(v.teacherId) ?? { n: 0, sum: 0 };
      c.n += 1;
      c.sum += v.best;
      counts.set(v.teacherId, c);
    }
    let topId: string | null = null;
    let top = { n: 0, sum: 0 };
    for (const [id, c] of counts) {
      if (c.n > top.n) {
        topId = id;
        top = c;
      }
    }
    if (topId !== null && top.n / n >= cfg.minShare) {
      return { status: 'match', teacherId: topId, similarity: top.sum / top.n, frames: n };
    }

    // 2. Усреднение L2-векторов окна (track centroid): сглаживает шум/смаз камеры,
    // когда на отдельных кадрах сходство колеблется на границе порога.
    const dim = votes[0].vec.length;
    if (dim > 0) {
      const sumVec = new Array<number>(dim).fill(0);
      for (const v of votes) {
        if (v.vec.length !== dim) continue;
        for (let i = 0; i < dim; i += 1) sumVec[i] += v.vec[i];
      }
      const centroid = normalize(sumVec);
      if (centroid.length === dim) {
        const cScore = this.scoreVector(centroid);
        const topShare = cScore.bestId ? (topCounts.get(cScore.bestId) ?? 0) / n : 0;
        if (
          cScore.bestId !== null &&
          cScore.best >= cfg.threshold &&
          cScore.best - cScore.second >= cfg.margin &&
          topShare >= cfg.minShare
        ) {
          return {
            status: 'match',
            teacherId: cScore.bestId,
            similarity: cScore.best,
            frames: n,
          };
        }
      }
    }

    return { status: 'unknown', similarity: meanBest, frames: n };
  }

  // Кто это мог быть: люди с наибольшим средним сходством по кадрам окна (для журнала).
  candidates(key: string, limit = 3): Candidate[] {
    const track = this.tracks.get(key);
    if (!track || track.votes.length === 0) return [];
    const n = track.votes.length;
    const sum = new Float64Array(this.teacherIds.length);
    for (const v of track.votes) {
      for (let i = 0; i < sum.length; i += 1) sum[i] += v.sims[i];
    }
    return Array.from(sum, (s, i) => ({ teacherId: this.teacherIds[i], similarity: s / n }))
      .sort((x, y) => y.similarity - x.similarity)
      .slice(0, limit);
  }

  // Лицо в кадре, но вектор для него использовать нельзя: накопленные кадры не стираем
  // и не даём ему «устареть».
  touch(key: string, now: number): void {
    const track = this.tracks.get(key);
    if (track) track.lastSeen = now;
  }

  // Забывает лица, которых давно не было в кадре.
  prune(now: number): void {
    const ttl = this.getConfig().trackTtlMs;
    for (const [key, track] of this.tracks) {
      if (now - track.lastSeen > ttl) this.tracks.delete(key);
    }
  }
}
