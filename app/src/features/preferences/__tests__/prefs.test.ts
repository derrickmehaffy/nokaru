/**
 * Synced preferences (preferences.md §2, §4), app side. Behind app-config `preferences: true`:
 * without it every preference stays the device value. With it, only touched keys upload at the first
 * sync (legacy values count as older than any server time), each later change is its own PATCH of
 * the changed key, and a server profile is adopted for every key that isn't waiting.
 */
import Storage from 'expo-sqlite/kv-store';

import { ApiError } from '@/api/client';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { clearGymAccountState } from '@/features/gym/accountState';
import { MUSIC_BUTTONS_KEY, musicButtonsOn, resetMusicButtonsCache } from '@/features/gym/musicButtons';
import { ONE_PAGE_KEY, onePageOn, resetOnePageCache } from '@/features/gym/onePage';
import { resetTickVibrateCache, TICK_VIBRATE_KEY, tickVibrateOn } from '@/features/gym/tickVibrate';
import { resetWarmupModeCache, WARMUP_SETS_KEY, warmupMode } from '@/features/gym/warmupSetting';
import { resetWorkoutLayoutCache, WORKOUT_LAYOUT_KEY, workoutLayout } from '@/features/gym/workoutLayout';
import { CHECK_IN_REMINDER_KEY, resetCheckInReminderCache } from '@/features/gyms/checkInReminder';
import { useNetwork } from '@/state/network';
import { applyServerPrefs, changePref, deviceGymDayLayout, flushPrefs, PREFS_SYNC_KEY, resetShowBothCache, SHOW_BOTH_KEY, showBothUnits } from '../prefs';

type Call = { path: string; method: string; body: { preferences?: Record<string, unknown> } | undefined };
let calls: Call[];
let server: { preferences: Record<string, unknown>; preferencesUpdatedAt: Record<string, string> };
let fail: ApiError | null;
const api = (async (path: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ path, method: init?.method ?? 'GET', body });
  if (fail) throw fail;
  // The server merges by key and answers the whole profile (§2)
  for (const [k, v] of Object.entries(body?.preferences ?? {})) {
    server.preferences[k] = v;
    server.preferencesUpdatedAt[k] = '2026-12-18T12:00:00.000Z';
  }
  return { units: 'imperial', ...structuredClone(server) };
}) as never;

const KEYS = [WORKOUT_LAYOUT_KEY, ONE_PAGE_KEY, WARMUP_SETS_KEY, TICK_VIBRATE_KEY, MUSIC_BUTTONS_KEY, CHECK_IN_REMINDER_KEY, SHOW_BOTH_KEY, PREFS_SYNC_KEY];
function resetCaches() {
  resetWorkoutLayoutCache();
  resetOnePageCache();
  resetWarmupModeCache();
  resetTickVibrateCache();
  resetMusicButtonsCache();
  resetCheckInReminderCache();
  resetShowBothCache();
}
/** A phone as it was before this release: these raw kv values, no sync state yet. */
function phone(values: Record<string, string>) {
  for (const k of KEYS) Storage.removeItemSync(k);
  for (const [k, v] of Object.entries(values)) Storage.setItemSync(k, v);
  resetCaches();
}
const sent = () => calls.filter((c) => c.method === 'PATCH').map((c) => c.body?.preferences);

beforeEach(() => {
  phone({});
  calls = [];
  fail = null;
  server = { preferences: {}, preferencesUpdatedAt: {} };
  useAppConfig.setState({ preferences: true });
  useNetwork.getState().setOnline(true);
});
afterEach(() => {
  useAppConfig.setState({ preferences: false });
  useNetwork.getState().setOnline(null);
});

describe('without the flag (an older server)', () => {
  beforeEach(() => useAppConfig.setState({ preferences: false }));

  it('a change stays on the phone and nothing is sent; a server profile is ignored', async () => {
    changePref('musicButtons', true, api);
    await flushPrefs(api);
    expect(musicButtonsOn()).toBe(true);
    applyServerPrefs({ preferences: { musicButtons: false, tickVibrate: false } }, api);
    expect(musicButtonsOn()).toBe(true);
    expect(tickVibrateOn()).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('the first sync', () => {
  it('uploads only touched keys (a value off its default), once, in one PATCH', async () => {
    phone({ [MUSIC_BUTTONS_KEY]: '1', [TICK_VIBRATE_KEY]: '1', [WARMUP_SETS_KEY]: 'auto' });
    applyServerPrefs(server, api);
    await flushPrefs(api);
    // tickVibrate '1' and warm-up 'auto' are the defaults: untouched, never sent
    expect(sent()).toEqual([{ musicButtons: true }]);
    applyServerPrefs(server, api);
    await flushPrefs(api);
    expect(sent()).toHaveLength(1);
  });

  it('an untouched phone uploads nothing and takes what the server has', async () => {
    server.preferences = { tickVibrate: false, warmupSets: 'off', showBothUnits: true };
    server.preferencesUpdatedAt = { tickVibrate: '2026-12-01T00:00:00.000Z', warmupSets: '2026-12-01T00:00:00.000Z', showBothUnits: '2026-12-01T00:00:00.000Z' };
    applyServerPrefs(server, api);
    await flushPrefs(api);
    expect(calls).toEqual([]);
    expect(tickVibrateOn()).toBe(false);
    expect(warmupMode()).toBe('off');
    expect(showBothUnits()).toBe(true);
  });

  it('a legacy touched value (no time) loses to a key the server already has', async () => {
    phone({ [MUSIC_BUTTONS_KEY]: '1', [CHECK_IN_REMINDER_KEY]: '1' });
    server.preferences = { musicButtons: false };
    server.preferencesUpdatedAt = { musicButtons: '2000-01-01T00:00:00.000Z' };
    applyServerPrefs(server, api);
    await flushPrefs(api);
    expect(musicButtonsOn()).toBe(false);
    // checkInLine isn't on the server: it uploads
    expect(sent()).toEqual([{ checkInLine: true }]);
  });

  it('a value changed here since this release wins over an older server time, and loses to a newer one', async () => {
    useAppConfig.setState({ preferences: false });
    changePref('tickVibrate', false);
    changePref('musicButtons', true);
    useAppConfig.setState({ preferences: true });
    server.preferences = { tickVibrate: true, musicButtons: false };
    server.preferencesUpdatedAt = { tickVibrate: '2000-01-01T00:00:00.000Z', musicButtons: '2999-01-01T00:00:00.000Z' };
    applyServerPrefs(server, api);
    await flushPrefs(api);
    expect(sent()).toEqual([{ tickVibrate: false }]);
    expect(tickVibrateOn()).toBe(false);
    expect(musicButtonsOn()).toBe(false);
  });
});

describe('the gym-day layout (§4)', () => {
  it('neither old key stored: untouched, nothing sent, the server decides', async () => {
    server.preferences = { gymDayLayout: 'list' };
    server.preferencesUpdatedAt = { gymDayLayout: '2026-12-01T00:00:00.000Z' };
    applyServerPrefs(server, api);
    await flushPrefs(api);
    expect(calls).toEqual([]);
    expect(deviceGymDayLayout()).toBe('list');
    expect(onePageOn()).toBe(false);
  });

  it.each([
    ['an explicit List, One at a time unstored (its old default, On)', { [WORKOUT_LAYOUT_KEY]: 'list' }, 'one-at-a-time'],
    ['List with One at a time off', { [WORKOUT_LAYOUT_KEY]: 'list', [ONE_PAGE_KEY]: '0' }, 'list'],
    ['only One at a time stored, off (layout unstored reads as the old List)', { [ONE_PAGE_KEY]: '0' }, 'list'],
    ['only One at a time stored, on', { [ONE_PAGE_KEY]: '1' }, 'one-at-a-time'],
    ['Swipe, whatever One at a time says', { [WORKOUT_LAYOUT_KEY]: 'swipe', [ONE_PAGE_KEY]: '0' }, 'swipe'],
  ])('%s uploads %s and the phone shows it', async (_name, kv, expected) => {
    phone(kv);
    applyServerPrefs(server, api);
    await flushPrefs(api);
    expect(sent()).toEqual([{ gymDayLayout: expected }]);
    expect(deviceGymDayLayout()).toBe(expected);
  });

  it('adopting a layout writes both device keys', () => {
    phone({ [WORKOUT_LAYOUT_KEY]: 'swipe' });
    Storage.setItemSync(PREFS_SYNC_KEY, JSON.stringify({ touched: {}, pending: {}, seeded: true }));
    applyServerPrefs({ preferences: { gymDayLayout: 'one-at-a-time' } }, api);
    expect(workoutLayout()).toBe('list');
    expect(onePageOn()).toBe(true);
    applyServerPrefs({ preferences: { gymDayLayout: 'swipe' } }, api);
    expect(workoutLayout()).toBe('swipe');
  });
});

describe('after the first sync', () => {
  beforeEach(() => Storage.setItemSync(PREFS_SYNC_KEY, JSON.stringify({ touched: {}, pending: {}, seeded: true })));

  it("a change is one PATCH with only that key, and the answer brings another device's change", async () => {
    server.preferences = { tickVibrate: false };
    changePref('showBothUnits', true, api);
    await flushPrefs(api);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: '/api/me/profile', method: 'PATCH', body: { preferences: { showBothUnits: true } } });
    expect(Object.keys(calls[0]!.body!)).toEqual(['preferences']);
    expect(tickVibrateOn()).toBe(false);
  });

  it('offline it waits, and a server read meanwhile never overwrites it; the next flush sends it', async () => {
    useNetwork.getState().setOnline(false);
    changePref('musicButtons', true, api);
    expect(calls).toEqual([]);
    applyServerPrefs({ preferences: { musicButtons: false } }, api);
    expect(musicButtonsOn()).toBe(true);
    useNetwork.getState().setOnline(true);
    await flushPrefs(api);
    expect(sent()).toEqual([{ musicButtons: true }]);
    await flushPrefs(api);
    expect(sent()).toHaveLength(1);
  });

  it('a refusal (400) drops the change; a network failure keeps it for the next flush', async () => {
    fail = new ApiError('offline');
    changePref('warmupSets', 'off', api);
    await flushPrefs(api);
    fail = null;
    await flushPrefs(api);
    expect(sent()).toEqual([{ warmupSets: 'off' }, { warmupSets: 'off' }]);
    fail = new ApiError('invalid', { status: 400 });
    changePref('tickVibrate', false, api);
    await flushPrefs(api);
    fail = null;
    await flushPrefs(api);
    expect(sent()).toHaveLength(3);
    expect(tickVibrateOn()).toBe(false);
  });

  it('a key a later server adds is ignored, and the known keys still apply (shared PreferencesAnswer, #894)', () => {
    const layout = deviceGymDayLayout();
    applyServerPrefs({ preferences: { futureKey: 'x', musicButtons: true, gymDayLayout: 'grid' }, preferencesUpdatedAt: { futureKey: 'soon' } }, api);
    expect(musicButtonsOn()).toBe(true);
    // An off-list layout reads as not set: the device keeps its own
    expect(deviceGymDayLayout()).toBe(layout);
  });

  it("one key's time that isn't a string drops only that time (QA 2 on #913)", async () => {
    Storage.setItemSync(PREFS_SYNC_KEY, JSON.stringify({ touched: { tickVibrate: '2026-12-10T00:00:00.000Z', musicButtons: '2026-12-10T00:00:00.000Z' }, pending: {}, seeded: false }));
    applyServerPrefs(
      { preferences: { tickVibrate: true, musicButtons: false }, preferencesUpdatedAt: { tickVibrate: '2999-01-01T00:00:00.000Z', musicButtons: 42 } },
      api,
    );
    await flushPrefs(api);
    // tickVibrate's newer server time still wins; musicButtons has no time, so the phone's stamp is newer
    expect(sent()).toEqual([{ musicButtons: false }]);
    expect(tickVibrateOn()).toBe(true);
  });

  it("a value that doesn't fit the list is ignored", () => {
    applyServerPrefs({ preferences: { gymDayLayout: 'grid', warmupSets: 3, showBothUnits: 'yes' } }, api);
    expect(warmupMode()).toBe('auto');
    expect(showBothUnits()).toBe(false);
  });
});

it("another account's sign-in clears the sync state, so its first sync runs again", async () => {
  Storage.setItemSync(PREFS_SYNC_KEY, JSON.stringify({ touched: {}, pending: { musicButtons: true }, seeded: true }));
  clearGymAccountState();
  expect(Storage.getItemSync(PREFS_SYNC_KEY)).toBeNull();
});
