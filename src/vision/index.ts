import type { EmbedResult, FaceEmbedder } from './FaceEmbedder';
import { HeuristicFaceDetector, type FaceDetector } from './FaceDetector';
import { reindexPhotos } from './reindex';
import { setIndexing } from './indexState';

export const ENGINE_LABEL = 'ArcFace (w600k_mbf) + ML Kit, поток кадров';

type EmbedderModule = typeof import('./PackageFaceEmbedder');
let embedderModule: EmbedderModule | null | undefined;

function loadEmbedderModule(): EmbedderModule | null {
  if (embedderModule === undefined) {
    try {
      embedderModule = require('./PackageFaceEmbedder') as EmbedderModule;
    } catch (error) {
      console.warn('Модуль распознавания недоступен', error);
      embedderModule = null;
    }
  }
  return embedderModule;
}

class UnavailableEmbedder implements FaceEmbedder {
  readonly modelVersion = 'unavailable';

  async embed(): Promise<EmbedResult> {
    return { ok: false, reason: 'no_model' };
  }
}

function createFaceEmbedder(): FaceEmbedder {
  const mod = loadEmbedderModule();
  return mod ? new mod.PackageFaceEmbedder() : new UnavailableEmbedder();
}

export const faceEmbedder: FaceEmbedder = createFaceEmbedder();

export function ensureModel(): { ok: boolean; error: string | null } {
  const mod = loadEmbedderModule();
  return mod
    ? mod.ensureFaceModel()
    : { ok: false, error: 'Нативный модуль детектора недоступен в этой сборке.' };
}

export function parseFaceData(data: readonly string[] | undefined): number[] | null {
  const mod = loadEmbedderModule();
  return mod ? mod.parseFaceData(data) : null;
}

export function embedFaceCrop(cropBase64: string | undefined): number[] | null {
  const mod = loadEmbedderModule();
  return mod ? mod.embedSingleCropBase64(cropBase64) : null;
}

function createFaceDetector(): FaceDetector {
  try {
    const { MlKitFaceDetector } = require('./MlKitFaceDetector') as typeof import('./MlKitFaceDetector');
    return new MlKitFaceDetector();
  } catch (error) {
    console.warn('Детектор лиц недоступен, используется запасной вариант', error);
    return new HeuristicFaceDetector();
  }
}

export const faceDetector: FaceDetector = createFaceDetector();

export async function reindexAll(): Promise<number> {
  setIndexing(true);
  try {
    ensureModel();
    return await reindexPhotos(faceEmbedder);
  } finally {
    setIndexing(false);
  }
}
