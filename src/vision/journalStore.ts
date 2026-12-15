import { useSyncExternalStore } from 'react';
import { RecognitionJournal } from './RecognitionJournal';
import type { JournalEntry } from './RecognitionJournal';

// Один журнал на все приложение. Живет, пока открыто приложение, на телефон не пишется.
export const recognitionJournal = new RecognitionJournal();

export function useJournal(): JournalEntry[] {
  return useSyncExternalStore(
    (listener) => recognitionJournal.subscribe(listener),
    () => recognitionJournal.getSnapshot(),
    () => recognitionJournal.getSnapshot()
  );
}
