import { detectFromBase64, initTensor } from 'vision-camera-face-detection';
import type { EmbedResult, FaceEmbedder } from './FaceEmbedder';

// Приоритетная модель: assets/models/w600k_mbf.tflite (ArcFace WebFace600K MobileFaceNet, ~6.8 МБ,
// вход 112x112, выход 512). Версия 'arcface-w600k-mbf-v1' включает 5-точечное выравнивание (Umeyama),
// flip-TTA и световые/теневые аугментации эталонов.
const MODEL_CANDIDATES = [
  { name: 'w600k_mbf', version: 'arcface-w600k-mbf-v1', label: 'ArcFace w600k_mbf (512d)' },
  { name: 'mobilefacenet', version: 'mobilefacenet-aligned-v3', label: 'MobileFaceNet (192d)' },
  { name: 'facenet_512', version: 'facenet512-aligned-v3', label: 'FaceNet-512' },
] as const;

export let FACE_MODEL_NAME: string = MODEL_CANDIDATES[0].name;
export let FACE_MODEL_VERSION: string = MODEL_CANDIDATES[0].version;

export type ModelState = { ok: boolean; error: string | null };

let state: ModelState | null = null;

export function ensureFaceModel(): ModelState {
  if (state?.ok) return state;
  const errors: string[] = [];

  for (const candidate of MODEL_CANDIDATES) {
    try {
      const status = initTensor(candidate.name);
      if (/success/i.test(status)) {
        FACE_MODEL_NAME = candidate.name;
        FACE_MODEL_VERSION = candidate.version;
        state = { ok: true, error: null };
        return state;
      }
      errors.push(`${candidate.name}: ${status}`);
    } catch (e) {
      errors.push(`${candidate.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  state = { ok: false, error: errors.join('; ') };
  return state;
}

export function parseFaceData(data: readonly string[] | undefined): number[] | null {
  if (!data || data.length === 0) return null;
  const v = new Array<number>(data.length);
  for (let i = 0; i < data.length; i += 1) {
    const x = Number(data[i]);
    if (!Number.isFinite(x)) return null;
    v[i] = x;
  }
  return v;
}

// Вычисляет вектор по base64-вырезке одного лица (runLandmarks: true для выравнивания по глазам).
export function embedSingleCropBase64(cropBase64: string | undefined): number[] | null {
  if (!cropBase64 || cropBase64.length < 64) return null;
  if (!ensureFaceModel().ok) return null;
  try {
    const clean = cropBase64.replace(/\s/g, '');
    const face = detectFromBase64({
      base64Image: clean,
      performanceMode: 'fast',
      runLandmarks: true,
      runContours: false,
      minFaceSize: 0.05,
    });
    if (!face) return null;
    const v = parseFaceData(face.data);
    if (!v || v.every((x) => x === 0)) return null;
    return v;
  } catch {
    return null;
  }
}

function l2(v: number[]): number[] {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s);
  return n === 0 ? v : v.map((x) => x / n);
}

export class PackageFaceEmbedder implements FaceEmbedder {
  get modelVersion(): string {
    ensureFaceModel();
    return FACE_MODEL_VERSION;
  }

  async embed(imageBase64: string): Promise<EmbedResult> {
    if (!imageBase64 || imageBase64.length < 128) return { ok: false, reason: 'bad_quality' };
    if (!ensureFaceModel().ok) return { ok: false, reason: 'no_model' };

    let face;
    try {
      face = detectFromBase64({
        base64Image: imageBase64,
        performanceMode: 'accurate',
        runLandmarks: true, // нужно для точного выравнивания по глазам в extractAlignedFaceBitmap
        runContours: false,
        minFaceSize: 0.05,
      });
    } catch (e) {
      console.warn('PackageFaceEmbedder: детектор упал', e);
      return { ok: false, reason: 'bad_quality' };
    }
    if (!face) return { ok: false, reason: 'no_face' };

    const vector = parseFaceData(face.data);
    if (!vector || vector.every((x) => x === 0)) return { ok: false, reason: 'bad_quality' };

    return { ok: true, embedding: { vector: l2(vector), modelVersion: FACE_MODEL_VERSION } };
  }
}
