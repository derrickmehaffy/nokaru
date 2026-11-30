/**
 * Developer options › Server (spec §8.8): presets, validation, Test connection
 * and the guarded switch.
 *
 * Sessions, local data and the outbox belong to one server. Switching:
 *  1. refuses while the outbox has ops (pending or failed), or a profile patch
 *     waits (counted as one entry), unless the caller
 *     explicitly discards them ("Sync first" or "Discard and switch");
 *  2. stops sync and holds it off for the whole switch;
 *  3. signs out (best-effort server sign-out, then the local session: token,
 *     role, /api/me cache);
 *  4. wipes every local data table, sync_state and the outbox, plus the kv
 *     profile caches and `auth.userId`;
 *  5. only then sets `server.url`.
 * Nothing from one server can be sent to another: the outbox is empty before
 * the URL changes, and no sync pass runs in between.
 */
import Constants from 'expo-constants';
import { count, eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import { resetAppConfig } from '@/features/appConfig/appConfig';
import { DEV_STEPS_KEY } from '@/features/health/devSample';

import { isAllowedServerUrl } from '../../api/guardUrl';
import { userAgent } from '../../api/userAgent';
import { START_SEEDED_KEY, USER_ID_KEY } from '../../auth/accountGuard';
import { signOut } from '../../auth/client';
import { clearLocalSession, ME_CACHE_KEY, readToken } from '../../auth/state';
import type { Db } from '../../data/db';
import { wipeTables } from '../../data/localTables';
import { outbox } from '../../data/schema';
import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { resetSyncRuntime, withSyncStopped } from '../../data/sync';
import { clearProfilePatch, pendingPatchCount } from '../../state/profilePatch';
import { DEFAULT_SERVER_URL, hostOf, resolveServerUrl, setServerUrl } from '../../state/serverUrl';

/** kv key of the cached profile (written by Today/setup when present). Cleared on a switch. */
export const PROFILE_CACHE_KEY = 'auth.profile';
/** Every kv key that belongs to the signed-in account on the current server. */
export const ACCOUNT_KV_KEYS = [ME_CACHE_KEY, PROFILE_CACHE_KEY, USER_ID_KEY, START_SEEDED_KEY] as const;

export interface ServerPreset {
  id: 'cloud' | 'emulator' | 'adb';
  label: string;
  url: string;
}

/** The owner's LAN address is never listed here: use adb reverse, or Custom. */
export const SERVER_PRESETS: readonly ServerPreset[] = [
  { id: 'cloud', label: 'Nokaru Cloud', url: DEFAULT_SERVER_URL },
  { id: 'emulator', label: 'Emulator host', url: 'http://10.0.2.2:1337' },
  { id: 'adb', label: 'This computer over adb reverse', url: 'http://localhost:1337' },
];

/**
 * Whether this build may talk http to the dev hosts. Release builds don't: they
 * have no cleartext at all (plugins/withNetworkSecurity.js).
 */
export function devHttpAllowed(): boolean {
  if (process.env.EXPO_PUBLIC_ALLOW_DEV_HTTP === '1') return true;
  const extra = Constants.expoConfig?.extra as { allowDevHttp?: unknown } | undefined;
  return extra?.allowDevHttp === true;
}

export const isHttp = (url: string) => /^http:\/\//i.test(url.trim());

/**
 * The only hosts an opt-in build's network security config lets through over
 * http (plugins/withNetworkSecurity.js DEV_HTTP_HOSTS). Kept equal to it, so the
 * app never accepts an http URL that Android would then block.
 */
export const DEV_HTTP_HOSTS = ['localhost', '127.0.0.1', '10.0.2.2'] as const;

const httpHost = (url: string) => hostOf(url).replace(/:\d+$/, '').toLowerCase();

export type UrlVerdict = { ok: true; url: string } | { ok: false; reason: string };

/** Validates a preset or custom URL for this build. */
export function checkServerUrl(raw: string, allowHttp = devHttpAllowed()): UrlVerdict {
  const url = raw.trim().replace(/\/+$/, '');
  if (!url) return { ok: false, reason: 'Enter a server address.' };
  if (!isAllowedServerUrl(url)) {
    return {
      ok: false,
      reason: isHttp(url)
        ? 'http only works for localhost, 10.0.2.2 or a private network address. Use https.'
        : 'Enter a full address, like https://example.com.',
    };
  }
  if (isHttp(url) && !allowHttp) return { ok: false, reason: 'This build only connects over https.' };
  if (isHttp(url) && !(DEV_HTTP_HOSTS as readonly string[]).includes(httpHost(url))) {
    return {
      ok: false,
      reason: 'http works only for localhost, 127.0.0.1 or 10.0.2.2. For a computer on your network, use adb reverse.',
    };
  }
  return { ok: true, url };
}

export interface OutboxCounts {
  pending: number;
  failed: number;
  total: number;
}

/** The outbox by status, as a query builder for drizzle's useLiveQuery. */
export function outboxStatusQuery(db: Db) {
  return db.select({ status: outbox.status, n: count() }).from(outbox).groupBy(outbox.status);
}

export function countsFromRows(rows: readonly { status: string; n: number }[]): OutboxCounts {
  const failed = rows.find((r) => r.status === 'failed')?.n ?? 0;
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  return { pending: total - failed, failed, total };
}

export function outboxCounts(db: Db): OutboxCounts {
  const total = db.select({ n: count() }).from(outbox).get()?.n ?? 0;
  const failed = db.select({ n: count() }).from(outbox).where(eq(outbox.status, 'failed')).get()?.n ?? 0;
  return { pending: total - failed, failed, total };
}

/** The outbox plus one pending entry for a waiting profile patch (PM ruling on L5): what sign-out and a switch count. */
export function unsyncedCounts(db: Db): OutboxCounts {
  const c = outboxCounts(db);
  const patch = pendingPatchCount();
  return { pending: c.pending + patch, failed: c.failed, total: c.total + patch };
}

/** "1 entry hasn't synced" / "3 entries haven't synced". */
export function unsyncedPhrase(n: number): string {
  return n === 1 ? "1 entry hasn't synced" : `${n} entries haven't synced`;
}

export type SwitchResult =
  | { ok: true; url: string }
  /** The outbox isn't empty: Sync first, or call again with discard. */
  | { ok: false; reason: 'outbox'; counts: OutboxCounts }
  | { ok: false; reason: 'invalid'; message: string }
  | { ok: false; reason: 'same' };

/**
 * Signed in: the C1 sign-out (best-effort server call, then the local session).
 * Signed out: only the local session, so an unreachable server can't stall the switch.
 */
async function signOutForSwitch(): Promise<void> {
  if (await readToken()) await signOut();
  else await clearLocalSession();
}

/**
 * Empties every local table (data, sync_state, outbox, and any table a later
 * feature adds, e.g. workout_sessions: data/localTables.ts reads them from
 * sqlite_master), the account's kv keys, the gym's account state and the pending
 * profile patch. Sync must be held.
 * Shared with Delete account (deleteAccount.ts). `server.url` is not touched.
 */
export function wipeLocal(db: Db): void {
  wipeTables(db, { includeOutbox: true });
  for (const key of ACCOUNT_KV_KEYS) Storage.removeItemSync(key);
  // The sample steps record names rows the wipe just deleted (devSample.ts; a plain key, so a
  // release bundle still holds no seed)
  Storage.removeItemSync(DEV_STEPS_KEY);
  clearAccountDeviceState();
  clearProfilePatch();
  resetSyncRuntime();
  // The app config (minimum version, connector address) was the old server's: read it again
  resetAppConfig();
}

/**
 * Switches to `rawUrl`. Without `discard`, refuses while the outbox has ops.
 * `signOutFn` is the C1 sign-out (server call best-effort, then the local session).
 */
export async function switchServer(
  db: Db,
  rawUrl: string,
  opts: { discard?: boolean; allowHttp?: boolean; signOutFn?: () => Promise<void> } = {},
): Promise<SwitchResult> {
  const verdict = checkServerUrl(rawUrl, opts.allowHttp);
  if (!verdict.ok) return { ok: false, reason: 'invalid', message: verdict.reason };
  if (verdict.url.toLowerCase() === resolveServerUrl().toLowerCase()) return { ok: false, reason: 'same' };

  const counts = unsyncedCounts(db);
  if (counts.total > 0 && !opts.discard) return { ok: false, reason: 'outbox', counts };

  let blocked: OutboxCounts | null = null;
  await withSyncStopped(async () => {
    // Re-check with sync held: an op enqueued after the first check (or by a sync
    // pass that was still finishing) is never wiped without consent.
    const again = unsyncedCounts(db);
    if (again.total > 0 && !opts.discard) {
      blocked = again;
      return;
    }
    // Sign out against the server the session belongs to, before the URL changes.
    await (opts.signOutFn ?? signOutForSwitch)();
    wipeLocal(db);
    setServerUrl(verdict.url);
  });
  const held = blocked as OutboxCounts | null;
  if (held) return { ok: false, reason: 'outbox', counts: held };
  return { ok: true, url: verdict.url };
}

export interface HealthResult {
  ok: boolean;
  /** HTTP status, or null when the request failed. */
  status: number | null;
  version: string | null;
  latencyMs: number;
  error?: string;
}

export const HEALTH_TIMEOUT_MS = 8_000;

/**
 * GET <url>/api/health without credentials. Redirects are refused (a redirect
 * could take a dev URL somewhere else). `clock` is injectable for tests.
 */
export async function testConnection(rawUrl: string, clock: () => number = Date.now): Promise<HealthResult> {
  const verdict = checkServerUrl(rawUrl);
  const started = clock();
  if (!verdict.ok) return { ok: false, status: null, version: null, latencyMs: 0, error: verdict.reason };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${verdict.url}/api/health`, {
      headers: { Accept: 'application/json', 'User-Agent': userAgent() },
      credentials: 'omit',
      redirect: 'manual',
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Math.round(clock() - started));
    const redirected =
      (res.status >= 300 && res.status < 400) ||
      res.type === 'opaqueredirect' ||
      (!!res.url && hostOf(res.url).toLowerCase() !== hostOf(verdict.url).toLowerCase());
    if (redirected) return { ok: false, status: res.status, version: null, latencyMs, error: 'The server redirected elsewhere.' };
    type Health = { ok?: unknown; strapiVersion?: unknown } | null;
    let body: Health;
    try {
      body = (await res.json()) as Health;
    } catch {
      body = null;
    }
    const version = typeof body?.strapiVersion === 'string' ? body.strapiVersion : null;
    const ok = res.ok && body?.ok === true;
    return { ok, status: res.status, version, latencyMs, ...(ok ? {} : { error: `Unexpected answer (${res.status}).` }) };
  } catch {
    return {
      ok: false,
      status: null,
      version: null,
      latencyMs: Math.max(0, Math.round(clock() - started)),
      error: "Couldn't reach the server.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** "Strapi 5.3.0" / "Strapi 0.0.0-experimental.898ca17" (shortened for the line). */
export function formatVersion(v: string | null): string {
  if (!v) return 'version unknown';
  const short = v.replace(/^(0\.0\.0-experimental)\.([0-9a-f]{7})[0-9a-f]*$/i, 'experimental $2');
  return `Strapi ${short}`;
}
