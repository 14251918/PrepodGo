import type { FaceEmbedding } from '../domain/Recognition';

export type EmbedFailure = 'no_face' | 'multiple_faces' | 'too_small' | 'bad_quality' | 'no_model';

export type EmbedResult =
  | { ok: true; embedding: FaceEmbedding }
  | { ok: false; reason: EmbedFailure };

export const FAIL_TEXT: Record<EmbedFailure, string> = {
  no_face: 'В кадре нет лица. Наведите камеру на человека.',
  multiple_faces: 'В кадре несколько лиц, нужно одно.',
  too_small: 'Лицо слишком далеко, подойдите чуть ближе.',
  bad_quality: 'Кадр слишком темный, засвечен или смазан.',
  no_model: 'Модель распознавания не загружена в это приложение.',
};

export interface FaceEmbedder {
  readonly modelVersion: string;
  embed(imageBase64: string, strictLive?: boolean): Promise<EmbedResult>;
}
