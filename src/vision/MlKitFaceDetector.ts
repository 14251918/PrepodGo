import { detectFromBase64 } from 'vision-camera-face-detection';
import type { DetectedFaceInfo, FaceDetector } from './FaceDetector';

// Детектор лиц на фото: ML Kit через vision-camera-face-detection (модель встроена в приложение).
// ВНИМАНИЕ: вызов detectFromBase64 синхронный и на время работы занимает JS-поток,
// поэтому на вход подаем уменьшенные копии (см. TeacherFormScreen).
export class MlKitFaceDetector implements FaceDetector {
  readonly isReal = true;

  async detect(base64: string): Promise<DetectedFaceInfo | null> {
    // initTensor не вызываем: модель распознавания не нужна, нужен только детектор.
    const f = detectFromBase64({
      base64Image: base64,
      performanceMode: 'accurate',
      runLandmarks: false,
      runContours: false,
      minFaceSize: 0.05,
    });
    if (!f) return null;

    // Нативный объект: читаем все сразу и дальше работаем с обычными данными.
    const b = f.bounds;
    const info: DetectedFaceInfo = {
      x: b.x,
      y: b.y,
      w: b.width,
      h: b.height,
      yaw: f.yawAngle,
      pitch: f.pitchAngle,
      roll: f.rollAngle,
    };

    // Защита: что именно пакет отдает, когда лица нет, мы на фото не проверяли.
    // Рамку нулевого размера или с нечисловыми значениями считаем «лица нет».
    const numbers = [info.x, info.y, info.w, info.h];
    if (!numbers.every((n) => Number.isFinite(n)) || info.w <= 0 || info.h <= 0) return null;

    return {
      ...info,
      yaw: Number.isFinite(info.yaw) ? info.yaw : 0,
      pitch: Number.isFinite(info.pitch) ? info.pitch : 0,
      roll: Number.isFinite(info.roll) ? info.roll : 0,
    };
  }
}
