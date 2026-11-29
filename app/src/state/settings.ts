import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import Storage from 'expo-sqlite/kv-store';

export type ThemePreference = 'dark' | 'light' | 'system';

export interface SettingsState {
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
}

// Persisted via the SQLite-backed key-value store (survives app restarts,
// readable offline). Later tasks add fields (e.g. serverUrl) here.
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      themePreference: 'dark',
      setThemePreference: (themePreference) => set({ themePreference }),
    }),
    {
      name: 'settings',
      storage: createJSONStorage(() => Storage),
      partialize: ({ themePreference }) => ({ themePreference }),
    },
  ),
);
