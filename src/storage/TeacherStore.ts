import type { PhotoDraft, TeacherInput } from '../domain/Teacher';
import { newId } from '../utils/id';
import { getDb } from './database';
import { writePhotos } from './PhotoRepository';

// Все записи преподавателя и его фото — одной транзакцией:
// при ошибке откатывается всё, «наполовину сохранённых» преподавателей не бывает.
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

  // photos — полный итоговый набор фото (см. writePhotos).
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
