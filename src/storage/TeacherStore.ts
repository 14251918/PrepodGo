import type { FaceEmbedding } from '../domain/Recognition';
import { MAX_PHOTOS } from '../utils/slots';
import type { PhotoDraft, TeacherInput } from '../domain/Teacher';
import { newId } from '../utils/id';
import { getDb } from './database';
import { writePhotos } from './PhotoRepository';

// Все записи преподавателя и его фото - одной транзакцией:
// при ошибке откатывается все, «наполовину сохраненных» преподавателей не бывает.
export const teacherStore = {
  async create(input: TeacherInput, photos: PhotoDraft[]): Promise<string> {
    const db = await getDb();
    const id = newId();
    const now = Date.now();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO teachers (id, full_name, department, description, avatar, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`,
        id,
        input.fullName,
        input.department,
        input.description,
        now,
        now
      );
      await writePhotos(db, id, photos);
    });
    return id;
  },

  // photos - полный итоговый набор фото (см. writePhotos).
  async update(id: string, input: TeacherInput, photos: PhotoDraft[]): Promise<void> {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE teachers SET full_name = ?, department = ?, description = ?, updated_at = ?
         WHERE id = ?`,
        input.fullName,
        input.department,
        input.description,
        Date.now(),
        id
      );
      await writePhotos(db, id, photos);
    });
  },

  // Каждый принятый кадр сохраняет текущую форму целиком. Идентификаторы
  // читаются внутри той же транзакции: повторное сохранение не создает дубликаты.
  async saveGuidedFrame(id: string | undefined, input: TeacherInput, photos: PhotoDraft[]) {
    const db = await getDb();
    const teacherId = id ?? newId();
    const now = Date.now();
    let saved: { id: string; slot: number }[] = [];
    await db.withTransactionAsync(async () => {
      if (id) {
        const result = await db.runAsync(
          'UPDATE teachers SET full_name = ?, department = ?, description = ?, updated_at = ? WHERE id = ?',
          input.fullName, input.department, input.description, now, teacherId
        );
        if (result.changes !== 1) throw new Error('Преподаватель не найден.');
      } else {
        await db.runAsync(
          `INSERT INTO teachers (id, full_name, department, description, avatar, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?)`,
          teacherId, input.fullName, input.department, input.description, now, now
        );
      }
      await writePhotos(db, teacherId, photos);
      saved = await db.getAllAsync<{ id: string; slot: number }>(
        'SELECT id, slot FROM teacher_photos WHERE teacher_id = ? ORDER BY slot', teacherId
      );
      if (saved.length !== photos.length) throw new Error('Не удалось сохранить все фотографии.');
    });
    return { teacherId, photos: saved };
  },

  // Только добавление: не удаляем и не перезаписываем другие фото.
  async appendPhoto(id: string, image: string, embedding: FaceEmbedding): Promise<void> {
    const db = await getDb();
    await db.withExclusiveTransactionAsync(async (tx) => {
      const teacher = await tx.getFirstAsync<{ id: string }>('SELECT id FROM teachers WHERE id = ?', id);
      if (!teacher) throw new Error('Преподаватель не найден.');
      const rows = await tx.getAllAsync<{ slot: number; image: string }>('SELECT slot, image FROM teacher_photos WHERE teacher_id = ?', id);
      if (rows.some((r) => r.image === image)) throw new Error('Этот снимок уже есть в базе.');
      const occupied = new Set(rows.map((r) => r.slot));
      const slot = Array.from({ length: MAX_PHOTOS }, (_, i) => i).find((i) => !occupied.has(i));
      if (slot === undefined || rows.length >= MAX_PHOTOS) throw new Error('Нет свободных ячеек для фото.');
      const now = Date.now();
      await tx.runAsync(`INSERT INTO teacher_photos (id, teacher_id, slot, image, model_version, dimension, vector, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, newId(), id, slot, image, embedding.modelVersion, embedding.vector.length, JSON.stringify(embedding.vector), now, now);
      const first = await tx.getFirstAsync<{ image: string }>('SELECT image FROM teacher_photos WHERE teacher_id = ? ORDER BY slot LIMIT 1', id);
      await tx.runAsync('UPDATE teachers SET avatar = ?, updated_at = ? WHERE id = ?', first?.image ?? null, now, id);
    });
  },

  // Только текст, фото не трогаем.
  async updateProfile(id: string, input: TeacherInput): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `UPDATE teachers SET full_name = ?, department = ?, description = ?, updated_at = ?
       WHERE id = ?`,
      input.fullName,
      input.department,
      input.description,
      Date.now(),
      id
    );
  },
};
