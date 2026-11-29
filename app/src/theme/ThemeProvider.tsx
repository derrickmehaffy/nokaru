import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { useSettings } from '@/state/settings';
import { tokens, type Palette } from './tokens';

export type Scheme = 'dark' | 'light';
export interface Theme {
  t: Palette;
  scheme: Scheme;
}

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const preference = useSettings((s) => s.themePreference);
  const system = useColorScheme();
  const scheme: Scheme =
    preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;
  const value = useMemo<Theme>(() => ({ t: tokens[scheme], scheme }), [scheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme must be used inside <ThemeProvider>');
  return theme;
}
