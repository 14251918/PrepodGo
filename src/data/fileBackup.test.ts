import { parseTeachersBackup, serializeTeachersBackup } from './fileBackup';
import type { Teacher } from '../domain/Teacher';

const sampleTeacher = (id: string, fullName: string): Teacher => ({
  id,
  fullName,
  department: 'Кафедра информатики',
  description: 'Доцент',
  avatar: 'img1',
  photosCount: 2,
  createdAt: 1000,
  updatedAt: 2000,
});

describe('fileBackup', () => {
  it('сериализует и разбирает всех преподавателей со всеми их фото', () => {
    const json = serializeTeachersBackup([
      { teacher: sampleTeacher('1', 'Иванов Иван Иванович'), photos: ['b64_1', 'b64_2'] },
      { teacher: sampleTeacher('2', 'Петров Пётр Петрович'), photos: [] },
    ]);

    const parsed = parseTeachersBackup(json);
    expect(parsed.length).toBe(2);
    expect(parsed[0].fullName).toBe('Иванов Иван Иванович');
    expect(parsed[0].photos).toEqual(['b64_1', 'b64_2']);
    expect(parsed[0].photoBase64).toBe('b64_1');
    expect(parsed[1].photos).toEqual([]);
    expect(parsed[1].photoBase64).toBeNull();
  });

  it('понимает старый формат teachers_seed.json с одиночным photoBase64', () => {
    const legacy = JSON.stringify({
      version: 1,
      teachers: [
        {
          fullName: ' Сидорова Анна ',
          department: 'ФТИ',
          description: 'Старший преподаватель',
          photoBase64: 'single_photo_b64',
        },
      ],
    });
    const parsed = parseTeachersBackup(legacy);
    expect(parsed.length).toBe(1);
    expect(parsed[0].fullName).toBe('Сидорова Анна');
    expect(parsed[0].photos).toEqual(['single_photo_b64']);
  });

  it('отклоняет битый JSON и пустой список', () => {
    expect(() => parseTeachersBackup('{bad')).toThrow();
    expect(() => parseTeachersBackup('{"teachers": []}')).toThrow();
  });
});
