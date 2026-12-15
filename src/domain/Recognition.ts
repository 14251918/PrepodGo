// КОНТРАКТ frontend <-> ML. Координаты box нормализованы: 0..1 относительно
// области превью (x, width - доля ширины; y, height - доля высоты).
export type BoundingBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DetectedFace = {
  id: string;
  box: BoundingBox;
};

export type FaceEmbedding = {
  vector: number[];
  modelVersion: string;
};

// pending - лицо найдено, но решения «кто это» пока нет (мало кадров или лицо повернуто).
export type RecognitionResult =
  | { status: 'match'; teacherId: string; similarity: number; face: DetectedFace }
  | { status: 'unknown'; similarity: number; face: DetectedFace }
  | { status: 'pending'; similarity: number; face: DetectedFace };

export type ScannerState =
  | 'INITIALIZING'
  | 'CAMERA_READY'
  | 'SEARCHING'
  | 'FACE_DETECTED'
  | 'MATCH'
  | 'UNKNOWN'
  | 'ERROR';
