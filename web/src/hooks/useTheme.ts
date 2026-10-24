import { useCallback, useState } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'waymark.theme';

function isChoice(v: string | null): v is ThemeChoice {
  return v === 'light' || v === 'dark' || v === 'system';
}

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return isChoice(v) ? v : 'system';
  } catch { return 'system'; }
}

export function applyTheme(choice: ThemeChoice): void {
  const el = document.documentElement;
  el.classList.remove('light', 'dark');
  if (choice !== 'system') el.classList.add(choice);
}

export function useTheme(): { theme: ThemeChoice; setTheme: (t: ThemeChoice) => void } {
  const [theme, set] = useState<ThemeChoice>(readTheme);
  const setTheme = useCallback((t: ThemeChoice): void => {
    set(t);
    applyTheme(t);
    try { localStorage.setItem(KEY, t); } catch { /* ignore */ }
  }, []);
  return { theme, setTheme };
}
