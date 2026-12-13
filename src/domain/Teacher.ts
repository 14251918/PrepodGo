import type { FaceEmbedding } from './Recognition';

export type Teacher = {
  id: string;
  fullName: string;
  department: string;
  description: string;
  // Миниатюра первого фото (base64 JPEG без префикса) или null — тогда рисуем инициалы.
  // Хранится как копия фото с наименьшей ячейкой и обновляется вместе с фото.
  avatar: string | null;
  // Сколько фото реально сохранено у преподавателя.
  photosCount: number;
  createdAt: number;
  updatedAt: number;
};

export type TeacherInput = {
  fullName: string;
  department: string;
  description: string;
};

// Сохранённое фото (без вектора — он нужен только распознаванию).
export type TeacherPhoto = {
  id: string;
  teacherId: string;
  slot: number;
  image: string; // base64 JPEG 256x256 без префикса
  modelVersion: string | null;
  hasEmbedding: boolean;
};

// Желаемое состояние одного фото при сохранении преподавателя.
// Список PhotoDraft — это ПОЛНЫЙ итоговый набор фото: чего в нём нет, будет удалено.
export type PhotoDraft = {
  id?: string; // id существующей записи; без id — новое фото
  slot: number;
  image: string;
  embedding: FaceEmbedding | null;
  changed: boolean; // false — запись не трогаем
};
