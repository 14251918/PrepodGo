// Журнал распознавания: кого камера опознала последними.
// Хранятся только опознанные преподаватели (status === 'match'), неизвестные лица игнорируются.
// Живет только в памяти (до закрытия приложения), на телефон не сохраняется.

export type JournalCandidate = { teacherId: string; similarity: number };

export type JournalEntry = {
  id: string;
  status: 'match';
  teacherId: string;
  similarity: number; // косинусное сходство лучшего кандидата (не вероятность)
  candidates: JournalCandidate[]; // кто это еще мог быть, по убыванию сходства
  firstSeen: number;
  lastSeen: number;
  count: number; // сколько раз человек появлялся (быстрые возвращения склеиваются в одну запись)
};

export type JournalEvent = {
  status: 'match' | 'unknown';
  teacherId: string | null;
  similarity: number;
  candidates: JournalCandidate[];
  time: number;
};

export const JOURNAL_MAX = 50; // сколько записей помнить
export const JOURNAL_MERGE_MS = 15000; // вернулся в течение этого времени = та же запись
export const JOURNAL_UPDATE_MS = 1000; // одну запись обновляем не чаще раза в секунду

export class RecognitionJournal {
  private list: JournalEntry[] = []; // новые первыми
  private snapshot: JournalEntry[] = [];
  private byTrack: Map<string, string> = new Map();
  private listeners: Set<() => void> = new Set();
  private nextId = 1;

  getSnapshot(): JournalEntry[] {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.list = [];
    this.byTrack.clear();
    this.commit();
  }

  // trackKey - одно и то же лицо в кадре (идентификатор слежения с номером сеанса камеры).
  // Неизвестные лица в журнал не записываются.
  record(trackKey: string, ev: JournalEvent): void {
    if (ev.status !== 'match' || !ev.teacherId) return;

    const existingId = this.byTrack.get(trackKey);
    const existing =
      existingId === undefined ? undefined : this.list.find((e) => e.id === existingId);

    if (existing) {
      if (ev.teacherId === existing.teacherId) {
        if (ev.time - existing.lastSeen < JOURNAL_UPDATE_MS) return;
        this.patch(existing.id, {
          lastSeen: ev.time,
          similarity: ev.similarity,
          candidates: ev.candidates,
        });
        return;
      }
      // На том же треке теперь опознан другой человек - создаем/склеиваем запись для нового.
    }

    const recent = this.findRecent(ev.teacherId, ev.time, null);
    if (recent) {
      this.byTrack.set(trackKey, recent.id);
      this.bump(recent.id, ev);
      return;
    }

    const entry: JournalEntry = {
      id: `j${this.nextId}`,
      status: 'match',
      teacherId: ev.teacherId,
      similarity: ev.similarity,
      candidates: ev.candidates,
      firstSeen: ev.time,
      lastSeen: ev.time,
      count: 1,
    };
    this.nextId += 1;
    this.list = [entry, ...this.list];
    this.byTrack.set(trackKey, entry.id);
    this.trim();
    this.commit();
  }

  private findRecent(
    teacherId: string,
    now: number,
    exceptId: string | null
  ): JournalEntry | undefined {
    return this.list.find(
      (e) =>
        e.id !== exceptId &&
        e.teacherId === teacherId &&
        now - e.lastSeen <= JOURNAL_MERGE_MS
    );
  }

  private patch(id: string, changes: Partial<JournalEntry>): void {
    this.list = this.list.map((e) => (e.id === id ? { ...e, ...changes } : e));
    this.commit();
  }

  private bump(id: string, ev: JournalEvent): void {
    const found = this.list.find((e) => e.id === id);
    if (!found) return;
    const updated: JournalEntry = {
      ...found,
      lastSeen: ev.time,
      similarity: ev.similarity,
      candidates: ev.candidates,
      count: found.count + 1,
    };
    this.list = [updated, ...this.list.filter((e) => e.id !== id)];
    this.commit();
  }

  private trim(): void {
    if (this.list.length <= JOURNAL_MAX) return;
    this.list = this.list.slice(0, JOURNAL_MAX);
    const alive = new Set(this.list.map((e) => e.id));
    for (const [key, id] of this.byTrack) {
      if (!alive.has(id)) this.byTrack.delete(key);
    }
  }

  private commit(): void {
    this.snapshot = [...this.list];
    this.listeners.forEach((listener) => listener());
  }
}
