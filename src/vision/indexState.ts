import { useSyncExternalStore } from 'react';

// Идет ли пересчет эталонов при запуске. Пока он идет, сканер не включает камеру:
// у нативной модели один интерпретатор на фото и на поток, одновременно их лучше не гонять.
// Сначала true: сканер не откроет камеру раньше, чем запуск пересчета завершится.
let indexing = true;
const listeners = new Set<() => void>();

export function setIndexing(value: boolean): void {
  if (indexing === value) return;
  indexing = value;
  listeners.forEach((listener) => listener());
}

export function useIndexing(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => indexing,
    () => indexing
  );
}
