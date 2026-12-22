/**
 * Synced preferences (docs/contracts/preferences.md §2, §4), app side.
 *
 * - **Behind app-config `preferences: true`.** Without it nothing here sends or reads anything: each
 *   preference stays the device value it is today, and Settings shows the old rows.
 * - **The device modules stay the read path.** The gym day keeps reading gym/workoutLayout,
 *   gym/onePage and the rest; this module writes them when a value is adopted from the server, so no
 *   screen needs to know where a value came from. Show both is new, so it has its own kv key here.
 * - **Touched keys:** a key is touched when the user set it on this device. The first run marks a
 *   device value touched only if it differs from today's default; `gymDayLayout` is touched when
 *   either old key (`gym.workoutLayout`, `gym.onePage`) is stored (#882). Those legacy marks have no
 *   time, so they count as older than any server time. From then on, every change is stamped.
 * - **First sync** (the first profile read with `preferences`): a touched key the server hasn't set
 *   is PATCHed; a key the server has wins, unless this device's touched time is newer.
 * - **Afterwards** every change is its own `PATCH { preferences: { key } }`, never in the profile's
 *   PUT. Offline it waits in `pending` for the next sync (useSyncTriggers' before-flush step). A
 *   profile from the server, or a PATCH's answer, is adopted for every key that isn't waiting.
 * - The sync state goes with the account (gym/accountState): another account's sign-in clears it,
 *   so that account's first sync runs again from this device's values.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import {
  GYM_DAY_LAYOUTS,
  PREFERENCE_KEYS,
  PreferencesAnswer,
  PreferencesUpdatedAtAnswer,
  type Preferences,
  type ProfilePatchInput,
} from '@nokaru/shared';

import { ApiError, apiFetch } from '@/api/client';
import { nowIso } from '@/data/clock';
import { runGuarded, type Api } from '@/data/sync';
import { serverHasPreferences } from '@/features/appConfig/appConfig';
import { MUSIC_BUTTONS_KEY, musicButtonsOn, setMusicButtons } from '@/features/gym/musicButtons';
import { ONE_PAGE_KEY, onePageOn, setOnePage } from '@/features/gym/onePage';
import { RATE_SETS_KEY, rateSetsOn, setRateSets } from '@/features/gym/rateSets';
import { setTickVibrate, TICK_VIBRATE_KEY, tickVibrateOn } from '@/features/gym/tickVibrate';
import { setWarmupMode, warmupMode, WARMUP_SETS_KEY } from '@/features/gym/warmupSetting';
import { setWorkoutLayout, WORKOUT_LAYOUT_KEY, workoutLayout } from '@/features/gym/workoutLayout';
import { CHECK_IN_REMINDER_KEY, checkInReminderOn, setCheckInReminder } from '@/features/gyms/checkInReminder';
import { useNetwork } from '@/state/network';

// The keys and values are the shared schema's (server/src/shared/schemas.ts, #894): one list for
// the server, the web and this app
export type GymDayLayout = (typeof GYM_DAY_LAYOUTS)[number];
export type PrefValues = Required<Preferences>;
export type PrefKey = keyof PrefValues;

export const PREF_KEYS: readonly PrefKey[] = PREFERENCE_KEYS;

/** kv: Show both (a new preference, so it lives here): '1' on. */
export const SHOW_BOTH_KEY = 'prefs.showBothUnits';
/** kv: the sync state (account data: gym/accountState clears it). */
export const PREFS_SYNC_KEY = 'prefs.sync';

interface SyncState {
  /** Touched keys: the time the user set it here, or null for a value set before this release. */
  touched: Partial<Record<PrefKey, string | null>>;
  /** Changes waiting to be sent. */
  pending: Partial<PrefValues>;
  /** The first sync with the server has run. */
  seeded: boolean;
}

function rawGet(key: string): string | null {
  try {
    return Storage.getItemSync(key);
  } catch {
    return null;
  }
}

// ── Each preference's device value ─────────────────────────────────────────────

const readShowBoth = (): boolean => rawGet(SHOW_BOTH_KEY) === '1';
const showBothStore = create<{ on: boolean }>()(() => ({ on: readShowBoth() }));

function writeShowBoth(on: boolean): void {
  try {
    if (on) Storage.setItemSync(SHOW_BOTH_KEY, '1');
    else Storage.removeItemSync(SHOW_BOTH_KEY);
  } catch {
    // A storage failure only loses the preference; this run still follows it
  }
  showBothStore.setState({ on });
}

/** Show both units (§3): the system first, the other in brackets. App 1's formatter reads this. */
export const showBothUnits = (): boolean => showBothStore.getState().on;
export const useShowBothUnits = (): boolean => showBothStore((s) => s.on);

/** The device's two layout settings as one (§4's table). */
export function deviceGymDayLayout(): GymDayLayout {
  if (workoutLayout() === 'swipe') return 'swipe';
  return onePageOn() ? 'one-at-a-time' : 'list';
}

function writeGymDayLayout(v: GymDayLayout): void {
  if (v === 'swipe') {
    setWorkoutLayout('swipe');
    return;
  }
  setWorkoutLayout('list');
  setOnePage(v === 'one-at-a-time');
}

const device: { [K in PrefKey]: { read: () => PrefValues[K]; write: (v: PrefValues[K]) => void } } = {
  showBothUnits: { read: showBothUnits, write: writeShowBoth },
  gymDayLayout: { read: deviceGymDayLayout, write: writeGymDayLayout },
  warmupSets: { read: warmupMode, write: setWarmupMode },
  tickVibrate: { read: tickVibrateOn, write: setTickVibrate },
  musicButtons: { read: musicButtonsOn, write: setMusicButtons },
  checkInLine: { read: checkInReminderOn, write: setCheckInReminder },
  rateSets: { read: rateSetsOn, write: setRateSets },
};

function readDevice<K extends PrefKey>(key: K): PrefValues[K] {
  return device[key].read();
}
function writeDevice<K extends PrefKey>(key: K, v: PrefValues[K]): void {
  device[key].write(v);
}

// ── The first run: which device values are the user's own ──────────────────────

/** Touched keys from the device's stored values (§2: differs from today's default; §4 for the layout). */
function legacyTouched(): SyncState['touched'] {
  const t: SyncState['touched'] = {};
  // Either old layout key stored is an explicit choice, whatever its value (#882)
  if (rawGet(WORKOUT_LAYOUT_KEY) !== null || rawGet(ONE_PAGE_KEY) !== null) t.gymDayLayout = null;
  if (rawGet(WARMUP_SETS_KEY) === 'off') t.warmupSets = null;
  if (rawGet(TICK_VIBRATE_KEY) === '0') t.tickVibrate = null;
  if (rawGet(MUSIC_BUTTONS_KEY) === '1') t.musicButtons = null;
  if (rawGet(CHECK_IN_REMINDER_KEY) === '1') t.checkInLine = null;
  if (rawGet(RATE_SETS_KEY) === '1') t.rateSets = null;
  return t;
}

/**
 * The layout a touched phone uploads, from the raw keys (§4): an unstored key at its old default
 * (List, One at a time on). Read raw, not through workoutLayout(), whose unstored default is now Swipe.
 */
function legacyGymDayLayout(): GymDayLayout {
  if (rawGet(WORKOUT_LAYOUT_KEY) === 'swipe') return 'swipe';
  return rawGet(ONE_PAGE_KEY) === '0' ? 'list' : 'one-at-a-time';
}

// ── The sync state ─────────────────────────────────────────────────────────────

function load(): SyncState {
  const raw = rawGet(PREFS_SYNC_KEY);
  if (raw) {
    try {
      const s = JSON.parse(raw) as Partial<SyncState>;
      if (s && typeof s === 'object') return { touched: s.touched ?? {}, pending: s.pending ?? {}, seeded: s.seeded === true };
    } catch {
      // unreadable: start again from the device's values
    }
  }
  const fresh: SyncState = { touched: legacyTouched(), pending: {}, seeded: false };
  save(fresh);
  return fresh;
}

function save(s: SyncState): void {
  try {
    Storage.setItemSync(PREFS_SYNC_KEY, JSON.stringify(s));
  } catch {
    // kv unavailable: the next run starts from the device's values again
  }
}

/** One key's waiting value (a generic setter: a loop's key is the whole union). */
function setPending<K extends PrefKey>(s: SyncState, key: K, value: PrefValues[K]): void {
  s.pending[key] = value;
}

/** The value this device uploads for a key: the layout's legacy mapping until the user changes it here. */
function uploadValue<K extends PrefKey>(key: K, s: SyncState): PrefValues[K] {
  if (key === 'gymDayLayout' && s.touched.gymDayLayout === null) return legacyGymDayLayout() as PrefValues[K];
  return readDevice(key);
}

// ── Sending ────────────────────────────────────────────────────────────────────

const guardedFlush = (): Promise<unknown> => runGuarded(apiFetch, (g) => flushPrefs(g)).catch(() => undefined);

function kick(api: Api | undefined): void {
  if (useNetwork.getState().online === false) return;
  void (api ? flushPrefs(api) : guardedFlush());
}

/** The user changed a preference in Settings (or the gym day's warm-up offer): kept here, and with the flag, sent. */
export function changePref<K extends PrefKey>(key: K, value: PrefValues[K], api?: Api): void {
  writeDevice(key, value);
  const s = load();
  s.touched[key] = nowIso();
  if (serverHasPreferences() && s.seeded) s.pending[key] = value;
  save(s);
  if (serverHasPreferences() && s.seeded) kick(api);
}

let flight: Promise<void> | null = null;

/** Sends the waiting changes: one PATCH with only `preferences`. Single-flight; never throws. */
export function flushPrefs(api: Api): Promise<void> {
  if (!flight) {
    flight = send(api).finally(() => {
      flight = null;
    });
  }
  return flight;
}

async function send(api: Api): Promise<void> {
  if (!serverHasPreferences()) return;
  const sent = { ...load().pending };
  if (Object.keys(sent).length === 0) return;
  let answer: unknown;
  try {
    // Only `preferences`, through the shared patch type: never another field (the profile's PUT has those)
    const body: ProfilePatchInput = { preferences: sent };
    answer = await api('/api/me/profile', { method: 'PATCH', body: JSON.stringify(body) });
  } catch (e) {
    // Refused (400, or no profile yet): drop what was sent; the phone keeps its values, the next read decides
    if (e instanceof ApiError && (e.kind === 'invalid' || e.status === 409)) {
      console.warn('prefs: the change was refused', e.kind);
      dropSent(sent);
    }
    // Anything else (offline, the server down, a sync stop): it waits for the next flush
    return;
  }
  dropSent(sent);
  // The answer is the truth (§2): adopt it for every key not changed again meanwhile
  applyServerPrefs(answer as Record<string, unknown> | null);
}

/** Clears sent keys that weren't changed again while the PATCH was out. */
function dropSent(sent: SyncState['pending']): void {
  const s = load();
  for (const k of Object.keys(sent) as PrefKey[]) if (s.pending[k] === sent[k]) delete s.pending[k];
  save(s);
}

// ── Receiving ──────────────────────────────────────────────────────────────────

function newer(touchedAt: string | null | undefined, serverAt: unknown): boolean {
  if (!touchedAt) return false; // legacy or untouched: older than any server time
  if (typeof serverAt !== 'string') return true;
  const a = Date.parse(touchedAt);
  const b = Date.parse(serverAt);
  return Number.isFinite(a) && (!Number.isFinite(b) || a > b);
}

/**
 * The per-key times, key by key (QA 2 on #913): a key whose time isn't a string is dropped alone,
 * so one bad entry never loses the others (each still parses with the shared answer shape).
 */
function timesOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const one = PreferencesUpdatedAtAnswer.safeParse({ [k]: v });
    if (one.success && typeof one.data[k] === 'string') out[k] = one.data[k];
  }
  return out;
}

/** A profile from the server (`/api/me` or a PATCH answer): its preferences, when the flag is on. */
export function applyServerPrefs(profile: Record<string, unknown> | null | undefined, api?: Api): void {
  if (!serverHasPreferences() || !profile) return;
  // The shared answer shape (#894): lenient, so a key a later server adds, or a value off a list,
  // reads as not set rather than failing
  const parsed = PreferencesAnswer.safeParse(profile.preferences);
  if (!parsed.success) return;
  const server = parsed.data as Partial<Record<PrefKey, PrefValues[PrefKey]>>;
  const times = timesOf(profile.preferencesUpdatedAt);
  const s = load();
  if (!s.seeded) {
    // First sync (§2): touched keys the server lacks, or holds older, go up; the server's win otherwise
    for (const key of PREF_KEYS) {
      const has = server[key] !== undefined;
      if (key in s.touched && (!has || newer(s.touched[key], times[key]))) {
        setPending(s, key, uploadValue(key, s));
        // The layout's legacy mapping becomes the device value too, so what's shown is what's sent
        if (key === 'gymDayLayout') writeDevice('gymDayLayout', s.pending.gymDayLayout as GymDayLayout);
      } else if (has) writeDevice(key, server[key] as never);
    }
    s.seeded = true;
    save(s);
    if (Object.keys(s.pending).length > 0) kick(api);
    return;
  }
  for (const key of PREF_KEYS) {
    if (key in s.pending) continue; // the user's own change waits to be sent: it wins (last write)
    if (server[key] !== undefined && server[key] !== readDevice(key)) writeDevice(key, server[key] as never);
  }
}

/** Tests: re-read Show both from storage. */
export function resetShowBothCache(): void {
  showBothStore.setState({ on: readShowBoth() });
}
