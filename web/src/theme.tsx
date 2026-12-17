import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type ThemePref = 'dark' | 'light' | 'system';
const Ctx = createContext<{ pref: ThemePref; setPref: (p: ThemePref) => void }>({ pref: 'dark', setPref: () => {} });

/**
 * Dark by default, like the app. The signed-in profile's `theme` wins once it's loaded
 * (ThemeFromProfile), so the web follows the setting the phone and Settings › Appearance save.
 * Nothing is kept in localStorage.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPref] = useState<ThemePref>(() => (new URLSearchParams(location.search).get('theme') as ThemePref) || 'dark');
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      document.documentElement.dataset.theme = pref === 'system' ? (mq.matches ? 'light' : 'dark') : pref;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [pref]);
  return <Ctx.Provider value={{ pref, setPref }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);

/** Applies the profile's theme when it loads or changes. Mounted inside StoreProvider. */
export function ThemeFromProfile({ theme }: { theme: ThemePref | undefined }) {
  const { setPref } = useTheme();
  useEffect(() => {
    if (theme) setPref(theme);
  }, [theme, setPref]);
  return null;
}
