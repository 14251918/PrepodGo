import { useEffect, useRef, useState } from 'react';

// Держит последнее непустое значение ещё holdMs после того, как оно пропало.
// Нужно, чтобы карточка результата не мигала, когда лицо на миг теряется.
export function useHeld<T>(value: T | null, holdMs: number): T | null {
  const ref = useRef<T | null>(null);
  const [, force] = useState(0);

  if (value !== null) ref.current = value;

  useEffect(() => {
    if (value !== null) return;
    const timer = setTimeout(() => {
      ref.current = null;
      force((n) => n + 1);
    }, holdMs);
    return () => clearTimeout(timer);
  }, [value, holdMs]);

  return value ?? ref.current;
}
