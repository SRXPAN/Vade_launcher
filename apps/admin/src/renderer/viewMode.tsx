import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/** 'simple': big buttons for everyday work (default). 'full': every setting, for those who know the program. */
export type ViewMode = 'simple' | 'full';
const KEY = 'vade.viewMode';

function load(): ViewMode {
  try {
    return localStorage.getItem(KEY) === 'full' ? 'full' : 'simple';
  } catch {
    return 'simple';
  }
}

const Ctx = createContext<{ mode: ViewMode; simple: boolean; setMode: (m: ViewMode) => void }>({ mode: 'simple', simple: true, setMode: () => undefined });

/** One switch for the whole program, remembered on this PC. */
export function ViewModeProvider({ children }: { children: ReactNode }) {
  const [mode, setNow] = useState<ViewMode>(load);
  const value = useMemo(
    () => ({
      mode,
      simple: mode === 'simple',
      setMode: (next: ViewMode) => {
        setNow(next);
        try {
          localStorage.setItem(KEY, next);
        } catch {
          // only until the program is closed
        }
      },
    }),
    [mode],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useViewMode = () => useContext(Ctx);
