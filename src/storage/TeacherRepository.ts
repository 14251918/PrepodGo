import type { Teacher } from '../domain/Teacher';
import { getDb } from './database';

type TeacherRow = {
  id: string;
  full_name: string;
  department: string;
  description: string;
  avatar: string | null;
  created_at: number;
  updated_at: number;
  photos_count: number;
};

const SELECT_SQL = `
  SELECT t.id, t.full_name, t.department, t.description, t.avatar,
         t.created_at, t.updated_at,
         (SELECT COUNT(*) FROM teacher_photos p WHERE p.teacher_id = t.id) AS photos_count
  FROM teachers t`;

function toTeacher(row: TeacherRow): Teacher {
  return {
    id: row.id,
    fullName: row.full_name,
    department: row.department,
    description: row.description,
    avatar: row.avatar,
    photosCount: row.photos_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Запись преподавателей и фото — в TeacherStore (одной транзакцией).
export interface TeacherRepository {
  getAll(): Promise<Teacher[]>;
  getById(id: string): Promise<Teacher | null>;
  delete(id: string): Promise<void>;
  deleteMany(ids: string[]): Promise<void>;
  deleteAll(): Promise<void>;
}

// Сколько id удаляем одним запросом (у SQLite есть предел на число параметров).
const DELETE_CHUNK = 500;

export const teacherRepository: TeacherRepository = {
  async getAll() {
    const db = await getDb();
    const rows = await db.getAllAsync<TeacherRow>(
      `${SELECT_SQL} ORDER BY t.full_name COLLATE NOCASE`
    );
    return rows.map(toTeacher);
  },

  async getById(id) {
    const db = await getDb();
    const row = await db.getFirstAsync<TeacherRow>(`${SELECT_SQL} WHERE t.id = ?`, id);
    return row ? toTeacher(row) : null;
  },

  async delete(id) {
    const db = await getDb();
    await db.runAsync('DELETE FROM teachers WHERE id = ?', id); // фото удалятся каскадом
  },

  // Несколько преподавателей одной транзакцией: при ошибке не удалится никто.
  async deleteMany(ids) {
    if (ids.length === 0) return;
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
        const chunk = ids.slice(i, i + DELETE_CHUNK);
        await db.runAsync(
          `DELETE FROM teachers WHERE id IN (${chunk.map(() => '?').join(',')})`,
          chunk
        );
      }
    });
  },

  async deleteAll() {
    const db = await getDb();
    await db.runAsync('DELETE FROM teachers');
  },
};
