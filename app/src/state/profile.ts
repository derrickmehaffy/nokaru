/**
 * The signed-in user's profile, cached on the device so Today works offline (its
 * targets, timezone and units). Filled from /api/me and from the setup save; cleared
 * with the local session. Kept under its own kv key, apart from the auth cache.
 *
 * It is the profile as this device knows it: the server's, with the pending profile patch
 * (state/profilePatch.ts, kv `profile.pendingPatch`) on top, so a change made offline shows at
 * once and a /api/me refresh never hides it while it waits to be sent.
 */
import { Profile } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { nowIso } from '@/data/clock';
import { useSettings } from '@/state/settings';

export const PROFILE_KEY = 'auth.profile';
/** kv key of the one coalesced pending profile patch (state/profilePatch.ts owns it). */
export const PROFILE_PATCH_KEY = 'profile.pendingPatch';
/**
 * kv key of when the server's profile was last stored here (ISO). The check-in's automatic steps
 * change waits for a check_ins pull completed after it (features/checkin/model.ts): a profile may
 * already carry another device's change whose check-in row hasn't been pulled yet.
 */
export const PROFILE_SERVER_AT_KEY = 'profile.serverAt';

/** The pending patch's fields, read straight from kv (null: none, or unreadable). */
function pendingFields(): Record<string, unknown> | null {
  try {
    const raw = Storage.getItemSync(PROFILE_PATCH_KEY);
    if (!raw) return null;
    const patch = (JSON.parse(raw) as { patch?: unknown }).patch;
    return patch && typeof patch === 'object' && !Array.isArray(patch) ? (patch as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `p` with the pending patch on top; `p` itself when there is none or the result doesn't parse. */
function withPending(p: Profile): Profile {
  const patch = pendingFields();
  if (!patch || Object.keys(patch).length === 0) return p;
  const merged = Profile.safeParse({ ...p, ...patch });
  return merged.success ? merged.data : p;
}

function read(): Profile | null {
  try {
    const raw = Storage.getItemSync(PROFILE_KEY);
    if (!raw) return null;
    const parsed = Profile.safeParse(JSON.parse(raw));
    // A kill between persisting a patch and caching the patched profile: put it back on top
    return parsed.success ? withPending(parsed.data) : null;
  } catch {
    return null;
  }
}

interface ProfileStore {
  profile: Profile | null;
}

export const useProfile = create<ProfileStore>()(() => ({ profile: read() }));

/**
 * Stores a profile the server answered with, the pending patch (if any) on top. Ignores (keeps the
 * old one) when it doesn't parse. `fromServer`: a real read of the server's profile (/api/me, the
 * setup save, a refusal's fresh GET): stamps PROFILE_SERVER_AT_KEY. Our own saves (a queued patch,
 * its acknowledgement, the dev seed) don't, so they never re-block the check-in's automatic steps
 * change.
 */
export function setProfile(raw: unknown, opts: { fromServer?: boolean } = {}): void {
  if (raw == null) return;
  const parsed = Profile.safeParse(raw);
  if (!parsed.success) {
    console.warn('profile: the server profile failed the shared schema; keeping the cached one');
    return;
  }
  const profile = withPending(parsed.data);
  useProfile.setState({ profile });
  // The theme follows the profile (settings audit 2026-12-17): a read from the server (sign-in, a
  // refresh) brings the web's choice to the phone. A change still waiting to be sent is on top, so
  // the phone's own newer choice wins. The device keeps its copy, so the first frame never flashes.
  if (opts.fromServer && useSettings.getState().themePreference !== profile.theme) useSettings.getState().setThemePreference(profile.theme);
  try {
    if (opts.fromServer) Storage.setItemSync(PROFILE_SERVER_AT_KEY, nowIso());
    Storage.setItemSync(PROFILE_KEY, JSON.stringify(profile));
  } catch (e) {
    console.warn('profile: could not cache the profile', e);
  }
}

export function clearProfile(): void {
  useProfile.setState({ profile: null });
  try {
    Storage.removeItemSync(PROFILE_SERVER_AT_KEY);
    Storage.removeItemSync(PROFILE_KEY);
  } catch {
    // nothing cached
  }
}
