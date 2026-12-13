import type { SQLiteDatabase } from 'expo-sqlite';
import type { FaceEmbedding } from '../domain/Recognition';
import type { PhotoDraft, TeacherPhoto } from '../domain/Teacher';
import { newId } from '../utils/id';
import { getDb } from './database';

// Эталон для сравнения: вектор конкретного фото конкретного преподавателя.
export type StoredEmbedding = {
  teacherId: string;
  photoId: string;
  modelVersion: string;
  vector: number[];
};

// Приводит фото преподавателя к списку drafts. ВЫЗЫВАТЬ ТОЛЬКО ВНУТРИ ТРАНЗАКЦИИ.
// drafts — полный итоговый набор: записи, которых в нём нет, удаляются; записи с id и
// changed=false не трогаются; записи без id добавляются; с id и changed=true обновляются
// (тот же id и та же ячейка — дубликатов не возникает).
// В конце teachers.avatar синхронизируется с фото из наименьшей ячейки.
export async function writePhotos(
  db: SQLiteDatabase,
  teacherId: string,
  drafts: PhotoDraft[]
): Promise<void> {
  const now = Date.now();

  const current = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM teacher_photos WHERE teacher_id = ?',
    teacherId
  );
  const keep = new Set(drafts.filter((d) => d.id).map((d) => d.id as string));
  for (const row of current) {
    if (!keep.has(row.id)) {
      await db.runAsync('DELETE FROM teacher_photos WHERE id = ?', row.id);
    }
  }

  for (const d of drafts) {
    const vector = d.embedding ? JSON.stringify(d.embedding.vector) : null;
    const modelVersion = d.embedding?.modelVersion ?? null;
    const dimension = d.embedding ? d.embedding.vector.length : null;

    if (d.id) {
      if (!d.changed) continue;
      await db.runAsync(
        `UPDATE teacher_photos
         SET image = ?, model_version = ?, dimension = ?, vector = ?, updated_at = ?
         WHERE id = ?`,
        d.image,
        modelVersion,
        dimension,
        vector,
        now,
        d.id
      );
    } else {
      await db.runAsync(
        `INSERT INTO teacher_photos
           (id, teacher_id, slot, image, model_version, dimension, vector, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newId(),
        teacherId,
        d.slot,
        d.image,
        modelVersion,
        dimension,
        vector,
        now,
        now
      );
    }
  }

  const first = await db.getFirstAsync<{ image: string }>(
    'SELECT image FROM teacher_photos WHERE teacher_id = ? ORDER BY slot LIMIT 1',
    teacherId
  );
  await db.runAsync(
    'UPDATE teachers SET avatar = ?, updated_at = ? WHERE id = ?',
    first?.image ?? null,
    now,
    teacherId
  );
}

type PhotoRow = {
  id: string;
  teacher_id: string;
  slot: number;
  image: string;
  model_version: string | null;
  has_vector: number;
};

type ReferenceRow = {
  id: string;
  teacher_id: string;
  model_version: string;
  vector: string;
};

export const photoRepository = {
  async listByTeacher(teacherId: string): Promise<TeacherPhoto[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<PhotoRow>(
      `SELECT id, teacher_id, slot, image, model_version, (vector IS NOT NULL) AS has_vector
       FROM teacher_photos WHERE teacher_id = ? ORDER BY slot`,
      teacherId
    );
    return rows.map((r) => ({
      id: r.id,
      teacherId: r.teacher_id,
      slot: r.slot,
      image: r.image,
      modelVersion: r.model_version,
      hasEmbedding: r.has_vector === 1,
    }));
  },

  // Эталоны для распознавания: только вектора текущей версии модели.
  async listReferences(modelVersion: string): Promise<StoredEmbedding[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<ReferenceRow>(
      `SELECT id, teacher_id, model_version, vector
       FROM teacher_photos WHERE vector IS NOT NULL AND model_version = ?`,
      modelVersion
    );
    const out: StoredEmbedding[] = [];
    for (const r of rows) {
      try {
        out.push({
          teacherId: r.teacher_id,
          photoId: r.id,
          modelVersion: r.model_version,
          vector: JSON.parse(r.vector) as number[],
        });
      } catch {
        console.warn('Повреждённый вектор у фото', r.id);
      }
    }
    return out;
  },

  // Фото, у которых нет вектора текущей модели (новые после миграции или после смены модели).
  async listNeedingEmbedding(modelVersion: string): Promise<{ id: string; image: string }[]> {
    const db = await getDb();
    return db.getAllAsync<{ id: string; image: string }>(
      `SELECT id, image FROM teacher_photos
       WHERE vector IS NULL OR model_version IS NULL OR model_version <> ?`,
      modelVersion
    );
  },

  async setEmbedding(photoId: string, embedding: FaceEmbedding): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `UPDATE teacher_photos
       SET model_version = ?, dimension = ?, vector = ?, updated_at = ?
       WHERE id = ?`,
      embedding.modelVersion,
      embedding.vector.length,
      JSON.stringify(embedding.vector),
      Date.now(),
      photoId
    );
  },
};
