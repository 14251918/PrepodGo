import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PhotoDraft, Teacher, TeacherInput } from '../../domain/Teacher';
import { getDb } from '../../storage/database';
import { photoRepository } from '../../storage/PhotoRepository';
import { teacherRepository } from '../../storage/TeacherRepository';
import { teacherStore, type SmartImportSavePlan, type SmartImportSaveResult } from '../../storage/TeacherStore';
import {
  DEFAULT_SETTINGS,
  settingsRepository,
  type Settings,
} from '../../storage/SettingsRepository';
import { ensureModel, faceEmbedder, reindexAll } from '../../vision';
import { setIndexing } from '../../vision/indexState';
import { MAX_PHOTOS } from '../../utils/slots';
import { seed } from '../../data/seed';
import {
  saveBackupJsonToFile,
  serializeTeachersBackup,
  shareBackupJson,
  type ExportedTeacher,
} from '../../data/fileBackup';
import { downloadPhotoBase64, fetchTeacherList, parseSource } from '../../data/siteImport';

export type ImportResult = { added: number; skipped: number; withoutPhoto: number };

// stage 'list': done = сколько преподавателей найдено, page/pages - какая кафедра по счету.
// stage 'save': done из total обработано.
export type SiteProgress = {
  stage: 'list' | 'save';
  done: number;
  total: number;
  page?: number;
  pages?: number;
};
export type SiteUpdateResult = {
  found: number;
  added: number;
  updated: number;
  unchanged: number;
  photoFailed: number;
  failedPages: number;
};

type AppData = {
  ready: boolean;
  error: string | null;
  teachers: Teacher[];
  settings: Settings;
  // photos - полный итоговый набор фото преподавателя (см. PhotoDraft).
  addTeacher(input: TeacherInput, photos: PhotoDraft[]): Promise<void>;
  updateTeacher(id: string, input: TeacherInput, photos: PhotoDraft[]): Promise<void>;
  saveGuidedFrame(
    id: string | undefined,
    input: TeacherInput,
    photos: PhotoDraft[]
  ): ReturnType<typeof teacherStore.saveGuidedFrame>;
  appendPhoto: typeof teacherStore.appendPhoto;
  applySmartImport(plan: SmartImportSavePlan): Promise<SmartImportSaveResult>;
  removeTeacher(id: string): Promise<void>;
  // Несколько преподавателей за одну операцию и одну перезагрузку списка.
  removeTeachers(ids: string[]): Promise<void>;
  clearAll(): Promise<void>;
  importSeed(onProgress?: (done: number, total: number) => void): Promise<ImportResult>;
  // Импорт преподавателей из выбранного пользователем файла (все фото каждого человека).
  importFromBackup(
    items: ExportedTeacher[],
    onProgress?: (done: number, total: number) => void
  ): Promise<ImportResult>;
  // Экспорт выбранных преподавателей со всеми их фото в JSON-файл (сохранение в папку или «Поделиться»).
  exportTeachers(
    ids: string[],
    mode?: 'save' | 'share'
  ): Promise<{ count: number; fileName?: string } | null>;
  refreshFromSite(onProgress?: (p: SiteProgress) => void): Promise<SiteUpdateResult>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
};

const AppDataContext = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData должен вызываться внутри AppDataProvider');
  return ctx;
}

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);

  const reloadTeachers = useCallback(async () => {
    setTeachers(await teacherRepository.getAll());
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await getDb();
        const [list, stored] = await Promise.all([
          teacherRepository.getAll(),
          settingsRepository.get(),
        ]);
        if (cancelled) return;
        setTeachers(list);
        setSettings(stored);
        setReady(true);

        // Если база пустая при первом запуске и в конфиге указан сайт кафедры -
        // один раз автоматически загружаем список преподавателей, фото и считаем эталоны.
        const source = parseSource(seed.source ?? '', seed.allDepartments);
        if (list.length === 0 && source && !(await settingsRepository.getFlag('autoSiteSyncDone'))) {
          setIndexing(true);
          (async () => {
            try {
              ensureModel();
              const { teachers: remote } = await fetchTeacherList(source);
              let added = 0;
              for (const item of remote) {
                if (cancelled) return;
                await new Promise<void>((r) => setTimeout(r, 0));
                const description = [item.post, item.email ? `Email: ${item.email}` : '']
                  .filter(Boolean)
                  .join('. ');
                const department = item.department || seed.defaultDepartment || '';
                let photo: PhotoDraft | null = null;
                if (item.photoUrls.length > 0) {
                  try {
                    const base64 = await downloadPhotoBase64(item.photoUrls);
                    const embedded = await faceEmbedder.embed(base64);
                    if (embedded.ok) {
                      photo = { slot: 0, image: base64, embedding: embedded.embedding, changed: true };
                    }
                  } catch (e) {
                    console.warn('Автозагрузка фото не удалась', item.fullName, e);
                  }
                }
                await teacherStore.create(
                  { fullName: item.fullName, department, description },
                  photo ? [photo] : []
                );
                added += 1;
              }
              if (added > 0) {
                await settingsRepository.setFlag('autoSiteSyncDone', true);
                if (!cancelled) await reloadTeachers();
              }
            } catch (e) {
              console.warn('Автозагрузка базы с сайта не удалась', e);
            } finally {
              setIndexing(false);
            }
          })();
        } else {
          // Досчитываем эмбеддинги у фото, у которых их еще нет (после миграции или смены модели).
          reindexAll()
            .then((count) => {
              if (!cancelled && count > 0) return reloadTeachers();
              return undefined;
            })
            .catch((e) => console.warn('reindexAll failed', e));
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadTeachers]);

  const addTeacher = useCallback(
    async (input: TeacherInput, photos: PhotoDraft[]) => {
      await teacherStore.create(input, photos);
      await reloadTeachers();
    },
    [reloadTeachers]
  );

  const updateTeacher = useCallback(
    async (id: string, input: TeacherInput, photos: PhotoDraft[]) => {
      await teacherStore.update(id, input, photos);
      await reloadTeachers();
    },
    [reloadTeachers]
  );

  const saveGuidedFrame = useCallback(
    async (id: string | undefined, input: TeacherInput, photos: PhotoDraft[]) => {
      const result = await teacherStore.saveGuidedFrame(id, input, photos);
      // Сбой обновления списка не должен превращать уже записанный кадр в ошибку записи.
      try {
        await reloadTeachers();
      } catch (e) {
        console.warn('reloadTeachers after guided save', e);
      }
      return result;
    },
    [reloadTeachers]
  );

  const appendPhoto = useCallback(
    async (...args: Parameters<typeof teacherStore.appendPhoto>) => {
      await teacherStore.appendPhoto(...args);
      try {
        await reloadTeachers();
      } catch (e) {
        console.warn('reloadTeachers after append', e);
      }
    },
    [reloadTeachers]
  );

  const applySmartImport = useCallback(
    async (plan: SmartImportSavePlan): Promise<SmartImportSaveResult> => {
      const result = await teacherStore.applySmartImport(plan);
      await reloadTeachers();
      return result;
    },
    [reloadTeachers]
  );

  const removeTeacher = useCallback(
    async (id: string) => {
      await teacherRepository.delete(id);
      await reloadTeachers();
    },
    [reloadTeachers]
  );

  const removeTeachers = useCallback(
    async (ids: string[]) => {
      await teacherRepository.deleteMany(ids);
      await reloadTeachers();
    },
    [reloadTeachers]
  );

  const clearAll = useCallback(async () => {
    await teacherRepository.deleteAll();
    await reloadTeachers();
  }, [reloadTeachers]);

  // Внутренняя функция: добавляет список преподавателей (из встроенной базы или из файла),
  // пропуская уже существующих по ФИО и считая эмбеддинги для всех фото.
  const importTeacherItems = useCallback(
    async (
      list: {
        fullName?: string;
        department?: string;
        description?: string;
        photos?: string[];
        photoBase64?: string | null;
      }[],
      onProgress?: (done: number, total: number) => void
    ): Promise<ImportResult> => {
      const existing = new Set(teachers.map((t) => t.fullName.trim().toLowerCase()));
      const result: ImportResult = { added: 0, skipped: 0, withoutPhoto: 0 };

      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        const name = (item.fullName ?? '').trim();
        const key = name.toLowerCase();

        if (!name || existing.has(key)) {
          result.skipped += 1;
        } else {
          const rawPhotos =
            item.photos && item.photos.length > 0
              ? item.photos
              : item.photoBase64
                ? [item.photoBase64]
                : [];
          const drafts: PhotoDraft[] = [];
          for (const b64 of rawPhotos.slice(0, MAX_PHOTOS)) {
            await new Promise<void>((r) => setTimeout(r, 0));
            const embedded = await faceEmbedder.embed(b64);
            if (embedded.ok) {
              drafts.push({
                slot: drafts.length,
                image: b64,
                embedding: embedded.embedding,
                changed: true,
              });
            }
          }
          await teacherStore.create(
            {
              fullName: name,
              department: item.department ?? '',
              description: item.description ?? '',
            },
            drafts
          );
          if (drafts.length === 0) result.withoutPhoto += 1;
          existing.add(key);
          result.added += 1;
        }
        onProgress?.(i + 1, list.length);
      }

      await reloadTeachers();
      return result;
    },
    [teachers, reloadTeachers]
  );

  // Импорт из src/data/teachers_seed.json (его делает tools/scrape_teachers.py).
  const importSeed = useCallback(
    async (onProgress?: (done: number, total: number) => void): Promise<ImportResult> =>
      importTeacherItems(seed.teachers ?? [], onProgress),
    [importTeacherItems]
  );

  // Импорт из пользовательского JSON-файла.
  const importFromBackup = useCallback(
    async (
      items: ExportedTeacher[],
      onProgress?: (done: number, total: number) => void
    ): Promise<ImportResult> => importTeacherItems(items, onProgress),
    [importTeacherItems]
  );

  // Экспорт выбранных преподавателей со всеми их фото в файл (сохранение в папку или «Поделиться»).
  const exportTeachers = useCallback(
    async (
      ids: string[],
      mode: 'save' | 'share' = 'save'
    ): Promise<{ count: number; fileName?: string } | null> => {
      const idSet = new Set(ids);
      const selected = teachers.filter((t) => idSet.has(t.id));
      if (selected.length === 0) {
        throw new Error('Не выбрано ни одного преподавателя.');
      }

      const bundle: { teacher: Teacher; photos: string[] }[] = [];
      for (const teacher of selected) {
        const stored = await photoRepository.listByTeacher(teacher.id);
        bundle.push({
          teacher,
          photos: stored.map((p) => p.image),
        });
      }

      const json = serializeTeachersBackup(bundle);
      if (mode === 'save') {
        const fileName = await saveBackupJsonToFile(json);
        if (!fileName) return null;
        return { count: bundle.length, fileName };
      }
      await shareBackupJson(json);
      return { count: bundle.length };
    },
    [teachers]
  );

  // Обновление списка с сайта (адрес лежит в seed.source). Интернет нужен только для
  // этой кнопки; без сети приложение работает с локальной базой.
  const refreshFromSite = useCallback(
    async (onProgress?: (p: SiteProgress) => void): Promise<SiteUpdateResult> => {
      const source = parseSource(seed.source ?? '', seed.allDepartments);
      if (!source) {
        throw new Error('В src/data/teachers_seed.json в поле "source" нет ссылки на сайт.');
      }

      onProgress?.({ stage: 'list', done: 0, total: 0 });
      const { teachers: list, failedPages } = await fetchTeacherList(
        source,
        (page, pages, found) => onProgress?.({ stage: 'list', done: found, total: 0, page, pages })
      );

      const byName = new Map(teachers.map((t) => [t.fullName.trim().toLowerCase(), t]));
      const seedByName = new Map(
        (seed.teachers ?? []).map((t) => [(t.fullName ?? '').trim().toLowerCase(), t])
      );
      const result: SiteUpdateResult = {
        found: list.length,
        added: 0,
        updated: 0,
        unchanged: 0,
        photoFailed: 0,
        failedPages,
      };

      const loadPhoto = async (photoUrls: string[]): Promise<PhotoDraft | null> => {
        if (photoUrls.length === 0) return null;
        try {
          const base64 = await downloadPhotoBase64(photoUrls);
          const embedded = await faceEmbedder.embed(base64);
          if (embedded.ok) {
            return { slot: 0, image: base64, embedding: embedded.embedding, changed: true };
          }
        } catch (e) {
          console.warn('Фото с сайта не загрузилось', photoUrls[0], e);
        }
        result.photoFailed += 1;
        return null;
      };

      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        const key = item.fullName.trim().toLowerCase();
        const description = [item.post, item.email ? `Email: ${item.email}` : '']
          .filter(Boolean)
          .join('. ');
        const department =
          item.department || seedByName.get(key)?.department || seed.defaultDepartment || '';
        const existing = byName.get(key);

        if (!existing) {
          const photo = await loadPhoto(item.photoUrls);
          await teacherStore.create(
            { fullName: item.fullName, department, description },
            photo ? [photo] : []
          );
          result.added += 1;
        } else {
          const needsPhoto = existing.photosCount === 0 && item.photoUrls.length > 0;
          const photo = needsPhoto ? await loadPhoto(item.photoUrls) : null;

          const profile: TeacherInput = {
            fullName: existing.fullName,
            department: existing.department.trim() ? existing.department : department,
            description: existing.description.trim() ? existing.description : description,
          };
          const profileChanged =
            profile.department !== existing.department ||
            profile.description !== existing.description;

          if (photo) {
            await teacherStore.update(existing.id, profile, [photo]);
            result.updated += 1;
          } else if (profileChanged) {
            await teacherStore.updateProfile(existing.id, profile);
            result.updated += 1;
          } else {
            result.unchanged += 1;
          }
        }
        onProgress?.({ stage: 'save', done: i + 1, total: list.length });
      }

      await reloadTeachers();
      return result;
    },
    [teachers, reloadTeachers]
  );

  const updateSettings = useCallback(async (patch: Partial<Settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    await settingsRepository.set(patch);
  }, []);

  const value = useMemo<AppData>(
    () => ({
      ready,
      error,
      teachers,
      settings,
      addTeacher,
      updateTeacher,
      saveGuidedFrame,
      appendPhoto,
      applySmartImport,
      removeTeacher,
      removeTeachers,
      clearAll,
      importSeed,
      importFromBackup,
      exportTeachers,
      refreshFromSite,
      updateSettings,
    }),
    [
      ready,
      error,
      teachers,
      settings,
      addTeacher,
      updateTeacher,
      saveGuidedFrame,
      appendPhoto,
      applySmartImport,
      removeTeacher,
      removeTeachers,
      clearAll,
      importSeed,
      importFromBackup,
      exportTeachers,
      refreshFromSite,
      updateSettings,
    ]
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}
