import { checkGuidedPose } from './guidedEnrollment';
import type { DetectedFaceInfo } from './FaceDetector';

const face: DetectedFaceInfo = { x: 175, y: 260, w: 290, h: 350, yaw: 0, pitch: 0, roll: 0 };
const front = { yaw: 0, pitch: 0 };
const side = { yaw: 20, pitch: 0 };
const opposite = { yaw: -20, pitch: 0 };
const tilt = { yaw: 0, pitch: 16 };
const check = (patch: Partial<DetectedFaceInfo>, step = 0, previous = [front, side, opposite, tilt]) =>
  checkGuidedPose({ ...face, ...patch }, 640, 900, step, previous).ok;

test('accepts five distinct poses', () => {
  expect(check({})).toBe(true);
  expect(check(side, 1)).toBe(true);
  expect(check(opposite, 2)).toBe(true);
  expect(check(tilt, 3)).toBe(true);
  expect(check({ pitch: -16 }, 4)).toBe(true);
});
test('requires opposite direction without assuming mirror sign', () => {
  expect(check(side, 2)).toBe(false);
  expect(check(tilt, 4)).toBe(false);
  expect(check(side, 2, [front, opposite])).toBe(true);
});
test('rejects missing, small, cut, off-center and tilted face', () => {
  expect(checkGuidedPose(null, 640, 900, 0, []).ok).toBe(false);
  expect(check({ w: 50 })).toBe(false);
  expect(check({ x: -1 })).toBe(false);
  expect(check({ x: 0 })).toBe(false);
  expect(check({ roll: 20 })).toBe(false);
  expect(check({ yaw: 40 }, 1)).toBe(false);
  expect(check({ pitch: 35 }, 3)).toBe(false);
  expect(check({ yaw: NaN })).toBe(false);
});
