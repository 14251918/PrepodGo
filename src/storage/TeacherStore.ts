import type { FaceEmbedding } from '../domain/Recognition';
import { MAX_PHOTOS } from '../utils/slots';
import type { PhotoDraft, TeacherInput } from '../domain/Teacher';
import { newId } from '../utils/id';
import { getDb } from './database';
import { writePhotos } from './PhotoRepository';

export type SmartImportSavePlan = {
  appendToExisting: {
    teacherId: string;
    photos: { image: string; embedding: FaceEmbedding }[];
  }[];
  createNew: {
    input: TeacherInput;
    photos: { image: string; embedding: FaceEmbedding }[];
  }[];
};

export type SmartImportSaveResult = {
  teachersCreated: number;
  teachersUpdated: number;
  photosAdded: number;
  skippedDuplicates: number;
  skippedByLimit: number;
};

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

  // Пакетное атомарное сохранение результатов умной загрузки фото.
  async applySmartImport(plan: SmartImportSavePlan): Promise<SmartImportSaveResult> {
    const db = await getDb();
    const res: SmartImportSaveResult = {
      teachersCreated: 0,
      teachersUpdated: 0,
      photosAdded: 0,
      skippedDuplicates: 0,
      skippedByLimit: 0,
    };

    await db.withExclusiveTransactionAsync(async (tx) => {
      const now = Date.now();

      for (const entry of plan.appendToExisting) {
        if (entry.photos.length === 0) continue;
        const teacher = await tx.getFirstAsync<{ id: string }>(
          'SELECT id FROM teachers WHERE id = ?',
          entry.teacherId
        );
        if (!teacher) continue;

        const existingRows = await tx.getAllAsync<{ slot: number; image: string }>(
          'SELECT slot, image FROM teacher_photos WHERE teacher_id = ?',
          entry.teacherId
        );
        const occupied = new Set(existingRows.map((r) => r.slot));
        const images = new Set(existingRows.map((r) => r.image));
        let addedForTeacher = 0;

        for (const photo of entry.photos) {
          if (images.has(photo.image)) {
            res.skippedDuplicates += 1;
            continue;
          }
          const slot = Array.from({ length: MAX_PHOTOS }, (_, i) => i).find((i) => !occupied.has(i));
          if (slot === undefined || occupied.size >= MAX_PHOTOS) {
            res.skippedByLimit += 1;
            continue;
          }
          await tx.runAsync(
            `INSERT INTO teacher_photos (id, teacher_id, slot, image, model_version, dimension, vector, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            newId(),
            entry.teacherId,
            slot,
            photo.image,
            photo.embedding.modelVersion,
            photo.embedding.vector.length,
            JSON.stringify(photo.embedding.vector),
            now,
            now
          );
          occupied.add(slot);
          images.add(photo.image);
          addedForTeacher += 1;
          res.photosAdded += 1;
        }

        if (addedForTeacher > 0) {
          const first = await tx.getFirstAsync<{ image: string }>(
            'SELECT image FROM teacher_photos WHERE teacher_id = ? ORDER BY slot LIMIT 1',
            entry.teacherId
          );
          await tx.runAsync(
            'UPDATE teachers SET avatar = ?, updated_at = ? WHERE id = ?',
            first?.image ?? null,
            now,
            entry.teacherId
          );
          res.teachersUpdated += 1;
        }
      }

      for (const entry of plan.createNew) {
        const cleanName = entry.input.fullName.trim();
        if (!cleanName || entry.photos.length === 0) continue;
        const uniquePhotos: { image: string; embedding: FaceEmbedding }[] = [];
        const seen = new Set<string>();
        for (const photo of entry.photos) {
          if (seen.has(photo.image)) {
            res.skippedDuplicates += 1;
            continue;
          }
          if (uniquePhotos.length >= MAX_PHOTOS) {
            res.skippedByLimit += 1;
            continue;
          }
          seen.add(photo.image);
          uniquePhotos.push(photo);
        }
        if (uniquePhotos.length === 0) continue;

        const id = newId();
        await tx.runAsync(
          `INSERT INTO teachers (id, full_name, department, description, avatar, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?)`,
          id,
          cleanName,
          entry.input.department.trim(),
          entry.input.description.trim(),
          now,
          now
        );
        const drafts: PhotoDraft[] = uniquePhotos.map((p, slot) => ({
          slot,
          image: p.image,
          embedding: p.embedding,
          changed: true,
        }));
        await writePhotos(tx, id, drafts);
        res.teachersCreated += 1;
        res.photosAdded += uniquePhotos.length;
      }
    });

    return res;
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
