import { photoRepository } from '../storage/PhotoRepository';
import type { FaceEmbedder } from './FaceEmbedder';
import { toEmbedderInput } from './imageSizes';

let running: Promise<number> | null = null;

// Досчитывает эмбеддинги для фото, у которых нет вектора текущей модели
// (после миграции или после смены модели). Картинка хранится в базе, поэтому
// пересчет не требует повторной съемки. Возвращает, для скольких фото вектор посчитан.
// Параллельные вызовы объединяются в один.
export function reindexPhotos(embedder: FaceEmbedder): Promise<number> {
  if (!running) {
    running = (async () => {
      const pending = await photoRepository.listNeedingEmbedding(embedder.modelVersion);
      let done = 0;
      for (const photo of pending) {
        try {
          // Сохраненное фото может быть 256 или 512 px: приводим к размеру эмбеддера.
          const input = await toEmbedderInput(photo.image);
          const res = await embedder.embed(input, false);
          if (res.ok) {
            await photoRepository.setEmbedding(photo.id, res.embedding);
            done += 1;
          }
        } catch (e) {
          console.warn('reindexPhotos: не удалось обработать фото', photo.id, e);
        }
        // Отдаем управление интерфейсу между фото.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      return done;
    })().finally(() => {
      running = null;
    });
  }
  return running;
}
