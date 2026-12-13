import {
  RecognitionJournal,
  JOURNAL_MAX,
  JOURNAL_MERGE_MS,
  JOURNAL_UPDATE_MS,
} from './RecognitionJournal';
import type { JournalEvent } from './RecognitionJournal';

const cand = [{ teacherId: 'A', similarity: 0.7 }];
const match = (teacherId: string, time: number, similarity = 0.7): JournalEvent => ({
  status: 'match',
  teacherId,
  similarity,
  candidates: cand,
  time,
});
const unknown = (time: number, similarity = 0.2): JournalEvent => ({
  status: 'unknown',
  teacherId: null,
  similarity,
  candidates: cand,
  time,
});

describe('RecognitionJournal', () => {
  it('новое опознанное лицо создаёт запись', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0));
    const list = j.getSnapshot();
    expect(list.length).toBe(1);
    expect(list[0].teacherId).toBe('A');
    expect(list[0].count).toBe(1);
  });

  it('неизвестные лица в журнал не попадают', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', unknown(0));
    expect(j.getSnapshot().length).toBe(0);
  });

  it('то же лицо в кадре не плодит записи и обновляется не чаще раза в секунду', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0, 0.7));
    j.record('s1:t1', match('A', JOURNAL_UPDATE_MS - 1, 0.9));
    expect(j.getSnapshot().length).toBe(1);
    expect(j.getSnapshot()[0].similarity).toBe(0.7);
    j.record('s1:t1', match('A', JOURNAL_UPDATE_MS + 1, 0.9));
    expect(j.getSnapshot().length).toBe(1);
    expect(j.getSnapshot()[0].similarity).toBe(0.9);
  });

  it('«неизвестно», потом опознан: создаётся запись найденного преподавателя', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', unknown(0));
    j.record('s1:t1', match('A', 100));
    const list = j.getSnapshot();
    expect(list.length).toBe(1);
    expect(list[0].status).toBe('match');
    expect(list[0].teacherId).toBe('A');
  });

  it('быстрое возвращение того же человека склеивается и увеличивает счётчик', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0));
    j.record('s1:t2', match('A', JOURNAL_MERGE_MS - 1));
    const list = j.getSnapshot();
    expect(list.length).toBe(1);
    expect(list[0].count).toBe(2);
  });

  it('возвращение позже окна склейки даёт новую запись', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0));
    j.record('s1:t2', match('A', JOURNAL_MERGE_MS + 1));
    expect(j.getSnapshot().length).toBe(2);
  });

  it('другой человек на том же лице даёт новую запись', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0));
    j.record('s1:t1', match('B', 5000));
    const list = j.getSnapshot();
    expect(list.length).toBe(2);
    expect(list[0].teacherId).toBe('B');
  });

  it('новые записи сверху', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0));
    j.record('s1:t2', match('B', 10));
    expect(j.getSnapshot()[0].teacherId).toBe('B');
  });

  it('запись обновляется новым объектом (нужно для перерисовки списка)', () => {
    const j = new RecognitionJournal();
    j.record('s1:t1', match('A', 0));
    const before = j.getSnapshot()[0];
    j.record('s1:t1', match('A', 5000, 0.8));
    expect(j.getSnapshot()[0] === before).toBe(false);
  });

  it('помнит не больше JOURNAL_MAX записей', () => {
    const j = new RecognitionJournal();
    for (let i = 0; i < JOURNAL_MAX + 10; i += 1) {
      j.record(`s1:t${i}`, match(`T${i}`, i * 10));
    }
    expect(j.getSnapshot().length).toBe(JOURNAL_MAX);
  });

  it('clear очищает и уведомляет подписчиков', () => {
    const j = new RecognitionJournal();
    let calls = 0;
    const off = j.subscribe(() => {
      calls += 1;
    });
    j.record('s1:t1', match('A', 0));
    j.clear();
    expect(j.getSnapshot().length).toBe(0);
    expect(calls).toBe(2);
    off();
    j.record('s1:t2', match('B', 0));
    expect(calls).toBe(2);
  });
});
