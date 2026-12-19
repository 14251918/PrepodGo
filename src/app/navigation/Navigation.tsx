import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type Tab = 'Scanner' | 'Teachers' | 'Settings';

export type StackRoute =
  | { name: 'TeacherDetails'; teacherId: string }
  | { name: 'TeacherForm'; teacherId?: string }
  | { name: 'SmartImport'; assets: { uri: string }[]; targetTeacherId?: string };

type Nav = {
  tab: Tab;
  stack: StackRoute[];
  setTab(tab: Tab): void;
  push(route: StackRoute): void;
  pop(): void;
  // Экран может перехватить кнопку «Назад»: guard возвращает true, если сам все обработал
  // (например, показал вопрос «Выйти без сохранения?»). null снимает перехват.
  setBackGuard(guard: (() => boolean) | null): void;
};

export const TAB_BAR_HEIGHT = 68;
export const TAB_BAR_BOTTOM = 12;

const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error('useNav должен вызываться внутри NavProvider');
  return ctx;
}

// Нижний отступ, чтобы контент не уходил под плавающий таб-бар.
export function useTabBarInset(): number {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + TAB_BAR_BOTTOM + insets.bottom + 12;
}

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [tab, setTabState] = useState<Tab>('Scanner');
  const [stack, setStack] = useState<StackRoute[]>([]);
  const guardRef = useRef<(() => boolean) | null>(null);

  const setTab = useCallback((next: Tab) => {
    setStack([]);
    setTabState(next);
  }, []);
  const push = useCallback((route: StackRoute) => setStack((s) => [...s, route]), []);
  const pop = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const setBackGuard = useCallback((guard: (() => boolean) | null) => {
    guardRef.current = guard;
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (guardRef.current && guardRef.current()) return true;
      if (stack.length > 0) {
        pop();
        return true;
      }
      if (tab !== 'Scanner') {
        setTab('Scanner');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [stack.length, tab, pop, setTab]);

  const value = useMemo(
    () => ({ tab, stack, setTab, push, pop, setBackGuard }),
    [tab, stack, setTab, push, pop, setBackGuard]
  );
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}
