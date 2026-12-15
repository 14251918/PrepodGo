import type { SQLiteDatabase } from 'expo-sqlite';

// Только добавляем новые миграции в конец, старые не редактируем.
// Версия схемы хранится в PRAGMA user_version.
export const MIGRATIONS: string[] = [
  `CREATE TABLE teachers (
     id TEXT PRIMARY KEY NOT NULL,
     full_name TEXT NOT NULL,
     department TEXT NOT NULL DEFAULT '',
     description TEXT NOT NULL DEFAULT '',
     avatar TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );`,
  `CREATE TABLE embeddings (
     id TEXT PRIMARY KEY NOT NULL,
     teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     model_version TEXT NOT NULL,
     dimension INTEGER NOT NULL,
     vector TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX idx_embeddings_teacher ON embeddings(teacher_id);`,
  `CREATE TABLE settings (
     key TEXT PRIMARY KEY NOT NULL,
     value TEXT NOT NULL
   );`,
  // Фото преподавателя - отдельная запись: картинка, ячейка (slot) и эмбеддинг лежат в одной строке,
  // поэтому фото нельзя «размножить» и каждое можно показать, заменить или удалить отдельно.
  // vector может быть NULL: эмбеддинг еще не посчитан (его досчитает reindex при запуске).
  // Старая таблица embeddings не удаляется и больше не используется.
  `CREATE TABLE teacher_photos (
     id TEXT PRIMARY KEY NOT NULL,
     teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     slot INTEGER NOT NULL,
     image TEXT NOT NULL,
     model_version TEXT,
     dimension INTEGER,
     vector TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     UNIQUE (teacher_id, slot)
   );
   CREATE INDEX idx_teacher_photos_teacher ON teacher_photos(teacher_id);
   INSERT INTO teacher_photos (id, teacher_id, slot, image, model_version, dimension, vector, created_at, updated_at)
     SELECT 'p' || id, id, 0, avatar, NULL, NULL, NULL, created_at, updated_at
     FROM teachers
     WHERE avatar IS NOT NULL AND avatar <> '';`,
];

export async function runMigrations(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;

  for (let version = current; version < MIGRATIONS.length; version += 1) {
    const sql = MIGRATIONS[version];
    const next = version + 1;
    await db.withTransactionAsync(async () => {
      await db.execAsync(sql);
      await db.execAsync(`PRAGMA user_version = ${next}`);
    });
  }
}
