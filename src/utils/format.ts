// «Иванова Мария Сергеевна» -> «Иванова М. С.»
export function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  const [surname, ...rest] = parts;
  if (rest.length === 0) return surname;
  return `${surname} ${rest.map((p) => `${p[0].toUpperCase()}.`).join(' ')}`;
}

// «Иванова Мария Сергеевна» -> «ИМ» (фамилия + имя)
export function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}
