import { getDb } from './database';
import { DEFAULT_ENROLLMENT_THRESHOLD } from '../vision/photoEnrollmentPolicy';

export type Settings = {
  // Порог совпадения: косинусное сходство векторов модели ArcFace w600k_mbf (не вероятность).
  threshold: number;
  enrollmentThreshold: number;
  showSimilarity: boolean;
  // Последняя выбранная камера сканера: при возврате на вкладку и после перезапуска остаётся она.
  cameraFacing: 'front' | 'back';
};

// Для ArcFace w600k_mbf (512d) с 5-точечным выравниванием и flip-TTA:
// чужие обычно до 0.25 (p95 ~0.16), свои под реальным светом и тенями 0.42–0.85.
export const DEFAULT_SETTINGS: Settings = {
  threshold: 0.4,
  enrollmentThreshold: DEFAULT_ENROLLMENT_THRESHOLD,
  showSimilarity: true,
  cameraFacing: 'front',
};

// Ключ 'arcfaceThreshold': при переходе с прежней модели (mobilefacenet, порог 0.55)
// на ArcFace w600k_mbf подхватывается новый порог по умолчанию без ручного сброса настроек.
const THRESHOLD_KEY = 'arcfaceThreshold';

export const settingsRepository = {
  async get(): Promise<Settings> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ key: string; value: string }>(
      'SELECT key, value FROM settings'
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));

    const threshold = Number(map.get(THRESHOLD_KEY));
    const enrollment = Number(map.get('enrollmentThreshold'));
    return {
      enrollmentThreshold:
        map.has('enrollmentThreshold') &&
        Number.isFinite(enrollment) &&
        enrollment >= 0.3 &&
        enrollment <= 0.9
          ? enrollment
          : DEFAULT_SETTINGS.enrollmentThreshold,
      threshold:
        map.has(THRESHOLD_KEY) && Number.isFinite(threshold)
          ? threshold
          : DEFAULT_SETTINGS.threshold,
      showSimilarity: map.has('showSimilarity')
        ? map.get('showSimilarity') === '1'
        : DEFAULT_SETTINGS.showSimilarity,
      cameraFacing: map.get('cameraFacing') === 'back' ? 'back' : DEFAULT_SETTINGS.cameraFacing,
    };
  },

  async set(patch: Partial<Settings>): Promise<void> {
    const db = await getDb();
    const entries: [string, string][] = [];
    if (patch.enrollmentThreshold !== undefined) {
      entries.push(['enrollmentThreshold', String(patch.enrollmentThreshold)]);
    }
    if (patch.threshold !== undefined) entries.push([THRESHOLD_KEY, String(patch.threshold)]);
    if (patch.showSimilarity !== undefined) {
      entries.push(['showSimilarity', patch.showSimilarity ? '1' : '0']);
    }
    if (patch.cameraFacing !== undefined) entries.push(['cameraFacing', patch.cameraFacing]);
    for (const [key, value] of entries) {
      await db.runAsync(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key,
        value
      );
    }
  },

  async getFlag(key: string): Promise<boolean> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      key
    );
    return row?.value === '1';
  },

  async setFlag(key: string, value: boolean): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value ? '1' : '0'
    );
  },
};
