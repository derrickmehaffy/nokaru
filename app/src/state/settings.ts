import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import Storage from 'expo-sqlite/kv-store';

export type ThemePreference = 'dark' | 'light' | 'system';

export interface SettingsState {
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
}

// Synchronous adapter over the SQLite kv-store: hydration then happens during
// store creation, so a saved preference never flashes a wrong first frame.
const syncStorage = createJSONStorage(() => ({
  getItem: (key: string) => Storage.getItemSync(key),
  setItem: (key: string, value: string) => Storage.setItemSync(key, value),
  removeItem: (key: string) => {
    Storage.removeItemSync(key);
  },
}));

// UI preferences only. The server URL is NOT in this blob: it lives under its
// own kv-store key `server.url` (see ./serverUrl.ts).
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      themePreference: 'dark',
      setThemePreference: (themePreference) => set({ themePreference }),
    }),
    {
      name: 'settings',
      version: 1,
      storage: syncStorage,
      partialize: ({ themePreference }) => ({ themePreference }),
      // Stub: add a step per version bump when the persisted shape changes.
      migrate: (persisted) => persisted as Partial<SettingsState>,
    },
  ),
);
