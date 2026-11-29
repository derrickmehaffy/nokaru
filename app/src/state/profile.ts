/**
 * The signed-in user's profile, cached on the device so Today works offline (its
 * targets, timezone and units). Filled from /api/me and from the setup save; cleared
 * with the local session. Kept under its own kv key, apart from the auth cache.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { parseProfile, type AppProfile } from '../setup/formulaBasis';

export const PROFILE_KEY = 'auth.profile';

function read(): AppProfile | null {
  try {
    const raw = Storage.getItemSync(PROFILE_KEY);
    if (!raw) return null;
    return parseProfile(JSON.parse(raw));
  } catch {
    return null;
  }
}

interface ProfileStore {
  profile: AppProfile | null;
}

export const useProfile = create<ProfileStore>()(() => ({ profile: read() }));

/** Stores a profile the server answered with. Ignores (keeps the old one) when it doesn't parse. */
export function setProfile(raw: unknown): void {
  if (raw == null) return;
  // Through the formulaBasis adapter: main's shared Profile only knows `sex` (TODO(#35)).
  const parsed = parseProfile(raw);
  if (!parsed) {
    console.warn('profile: the server profile failed the shared schema; keeping the cached one');
    return;
  }
  useProfile.setState({ profile: parsed });
  try {
    Storage.setItemSync(PROFILE_KEY, JSON.stringify(parsed));
  } catch (e) {
    console.warn('profile: could not cache the profile', e);
  }
}

export function clearProfile(): void {
  useProfile.setState({ profile: null });
  try {
    Storage.removeItemSync(PROFILE_KEY);
  } catch {
    // nothing cached
  }
}
