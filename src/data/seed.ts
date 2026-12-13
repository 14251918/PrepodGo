import rawSeed from './teachers_seed.json';

// Формат файла, который собирает tools/scrape_teachers.py.
export type SeedTeacher = {
  fullName: string;
  department?: string;
  description?: string;
  photoBase64?: string | null; // квадратный JPEG 256x256, base64 без префикса
  sourceUrl?: string;
};

export type SeedFile = {
  version: number;
  // Адрес страницы, по которой работает кнопка «Обновить с сайта». Допустима подпись
  // после адреса, например "https://site/ (Все кафедры ФТИ)".
  source?: string;
  // Необязательно: true — обойти все кафедры из бокового меню (как scrape_teachers.py --all).
  allDepartments?: boolean;
  // Необязательно: кафедра для новых преподавателей, если на странице её не нашли.
  defaultDepartment?: string;
  generatedAt?: string;
  teachers: SeedTeacher[];
};

export const seed = rawSeed as unknown as SeedFile;
