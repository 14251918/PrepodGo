import { detectFromBase64 } from 'vision-camera-face-detection';
import type { DetectedFaceInfo, FaceDetector } from './FaceDetector';

function normalizeFace(raw: {
  x: unknown;
  y: unknown;
  w: unknown;
  h: unknown;
  yaw: unknown;
  pitch: unknown;
  roll: unknown;
}): DetectedFaceInfo | null {
  const x = Number(raw.x);
  const y = Number(raw.y);
  const w = Number(raw.w);
  const h = Number(raw.h);
  if (![x, y, w, h].every((n) => Number.isFinite(n)) || w <= 0 || h <= 0) return null;
  const yaw = Number(raw.yaw);
  const pitch = Number(raw.pitch);
  const roll = Number(raw.roll);
  return {
    x,
    y,
    w,
    h,
    yaw: Number.isFinite(yaw) ? yaw : 0,
    pitch: Number.isFinite(pitch) ? pitch : 0,
    roll: Number.isFinite(roll) ? roll : 0,
  };
}

// Детектор лиц на фото: ML Kit через vision-camera-face-detection (модель встроена в приложение).
// ВНИМАНИЕ: вызов detectFromBase64 синхронный и на время работы занимает JS-поток,
// поэтому на вход подаем уменьшенные копии (см. TeacherFormScreen / autoFacePhoto).
export class MlKitFaceDetector implements FaceDetector {
  readonly isReal = true;

  async detectAll(base64: string): Promise<DetectedFaceInfo[]> {
    // initTensor не вызываем: модель распознавания не нужна, нужен только детектор.
    const f = detectFromBase64({
      base64Image: base64,
      performanceMode: 'accurate',
      runLandmarks: false,
      runContours: false,
      minFaceSize: 0.05,
    });
    if (!f) return [];

    // Нативный модуль возвращает все лица JSON-массивом в message (отсортировано по убыванию площади).
    const msg = f.message?.trim();
    if (msg && msg.startsWith('[')) {
      try {
        const parsed = JSON.parse(msg);
        if (Array.isArray(parsed)) {
          const valid = parsed
            .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
            .map((item) =>
              normalizeFace({
                x: item.x,
                y: item.y,
                w: item.w,
                h: item.h,
                yaw: item.yaw,
                pitch: item.pitch,
                roll: item.roll,
              })
            )
            .filter((item): item is DetectedFaceInfo => item !== null);
          if (valid.length > 0) return valid;
        }
      } catch {
        // Откатываемся к одиночному bounds ниже.
      }
    }

    // Нативный объект: читаем все сразу и дальше работаем с обычными данными.
    const b = f.bounds;
    const single = normalizeFace({
      x: b.x,
      y: b.y,
      w: b.width,
      h: b.height,
      yaw: f.yawAngle,
      pitch: f.pitchAngle,
      roll: f.rollAngle,
    });
    return single ? [single] : [];
  }

  async detect(base64: string): Promise<DetectedFaceInfo | null> {
    const all = await this.detectAll(base64);
    return all[0] ?? null;
  }
}
