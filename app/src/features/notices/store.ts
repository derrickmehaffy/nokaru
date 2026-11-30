/**
 * Notices on this phone: the last good answer (kv, so they show offline too) and the dismissed
 * ids (kv). Nothing goes back to the server: no reads, dismissals or deliveries are tracked
 * (contract). Notices are the same for every account, so this is device state.
 */
import * as Application from 'expo-application';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { apiFetch } from '@/api/client';
import { now } from '@/data/clock';
import { pruneDismissed, shouldFetch, versionCodeOf } from './logic';
import { NoticesEnvelope, parseNotices, type Notice } from './schema';

export const NOTICES_CACHE_KEY = 'notices.cache';
export const NOTICES_DISMISSED_KEY = 'notices.dismissed';

interface NoticesState {
  notices: Notice[];
  fetchedAt: number | null;
  dismissed: Set<string>;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = Storage.getItemSync(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown): void {
  try {
    Storage.setItemSync(key, JSON.stringify(value));
  } catch {
    // a storage failure only loses the cache
  }
}

function load(): NoticesState {
  const cache = readJson<{ notices?: unknown[]; fetchedAt?: number }>(NOTICES_CACHE_KEY, {});
  return {
    // Re-checked on the way in: a cache written by an older build can't show anything invalid
    notices: parseNotices(Array.isArray(cache.notices) ? cache.notices : []),
    fetchedAt: typeof cache.fetchedAt === 'number' ? cache.fetchedAt : null,
    dismissed: new Set(readJson<string[]>(NOTICES_DISMISSED_KEY, []).filter((x) => typeof x === 'string')),
  };
}

export const useNotices = create<NoticesState>()(() => load());

/** This build's versionCode (null in a dev or unknown build). */
export function installedVersionCode(): number | null {
  return versionCodeOf(Application.nativeBuildVersion);
}

let inFlight: Promise<void> | null = null;

/**
 * Fetch GET /api/notices when due (or `force`). A failure keeps the last good list: notices are
 * a nicety, never an error on screen. Auth errors are left to the rest of the app (this read
 * never signs anyone out).
 */
export function refreshNotices(opts: { force?: boolean } = {}): Promise<void> {
  if (inFlight) return inFlight;
  const t = now();
  if (!opts.force && !shouldFetch(useNotices.getState().fetchedAt, t)) return Promise.resolve();
  inFlight = (async () => {
    try {
      const body = await apiFetch('/api/notices', { schema: NoticesEnvelope, handleAuthErrors: false });
      const notices = parseNotices(body.data);
      const dismissed = pruneDismissed(useNotices.getState().dismissed, notices);
      useNotices.setState({ notices, fetchedAt: t, dismissed });
      writeJson(NOTICES_CACHE_KEY, { notices, fetchedAt: t });
      writeJson(NOTICES_DISMISSED_KEY, [...dismissed]);
    } catch {
      // offline, signed out, server error: keep what we have, try again later
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function dismissNotice(id: string): void {
  const dismissed = new Set(useNotices.getState().dismissed).add(id);
  useNotices.setState({ dismissed });
  writeJson(NOTICES_DISMISSED_KEY, [...dismissed]);
}

/** Tests and the Developer screen: forget everything. */
export function resetNotices(): void {
  try {
    Storage.removeItemSync(NOTICES_CACHE_KEY);
    Storage.removeItemSync(NOTICES_DISMISSED_KEY);
  } catch {
    // ignore
  }
  useNotices.setState({ notices: [], fetchedAt: null, dismissed: new Set() });
}
