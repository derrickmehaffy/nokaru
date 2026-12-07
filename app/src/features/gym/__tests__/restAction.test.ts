/**
 * "Log as planned" on the "Rest done" notification (restAction.ts, restActionHandler.ts,
 * restActionTask.ts), with Security's conditions (2026-12-04): the one-time nonce and what the
 * notification carries, every check the handler makes, single use, the clears, the set it names
 * (warm-ups first, #620's rule), quiet handling (no request, no new draft), the lock-screen flag and
 * the fallback flag, and the background task's registration.
 */
import { Platform } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

import { setClock } from '@/data/clock';
import { createDb } from '@/data/db';
import { listOps } from '@/data/outbox';
import { clearGymAccountState } from '../accountState';
import { saveSession } from '../data';
import {
  clearDraft,
  DRAFT_KEY,
  loadDraft,
  REST_ACTION_KEY,
  restNextLabel,
  saveDraft,
  setWeight,
  slotName,
  slotOrder,
  tickSet,
  toSessionInput,
  type GymDraft,
} from '../draft';
import { liveDraft, OTHER_SESSION, SESSION, T0 } from '../live/testing';
import { resetRestDoneCategory, setRestNotification } from '../notify';
import {
  ACCOUNT_KEY,
  adoptStoredTicks,
  LOG_PLANNED_ACTION,
  LOG_PLANNED_OPENS_APP,
  logPlannedTick,
  plannedNextSet,
  readRestAction,
  REST_DONE_CATEGORY,
  restActionPlan,
  setKeyOf,
  STALE_GRACE_MS,
  TOKEN_KEY,
  undoNotifTicks,
  unshownNotifTicks,
  type RestActionData,
} from '../restAction';
import { handleLastRestActionResponse, handleRestActionResponse } from '../restActionHandler';
import { newRest } from '../timer';
import { warmupRestSeconds } from '../warmup';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { AUTH_TOKEN_KEY } from '@/api/client';
import { clearLocalSession } from '@/auth/state';

/** Signed in: the session token exists (a test signs out by clearing it). */
const mockSecure = new Map<string, string>([['auth.token', 'test-session-token']]);
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockSecure.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockSecure.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockSecure.delete(k)),
}));
let mockBytes = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000009'),
  getRandomBytes: jest.fn((n: number) => {
    mockBytes++;
    return Uint8Array.from({ length: n }, (_, i) => (mockBytes * 31 + i) % 256);
  }),
}));
const crypto = jest.requireMock<{ getRandomBytes: jest.Mock }>('expo-crypto');
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationCategoryAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'n-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => undefined),
  dismissNotificationAsync: jest.fn(async () => undefined),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  clearLastNotificationResponseAsync: jest.fn(async () => undefined),
  registerTaskAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<Record<string, jest.Mock>>('expo-notifications');
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
jest.mock('@/api/client', () => ({ ...jest.requireActual<object>('@/api/client'), apiFetch: jest.fn() }));
const api = jest.requireMock<{ apiFetch: jest.Mock }>('@/api/client');

const ACCOUNT = 'u-account-1';
/** The rest's end: wall clock for the timer, as on the device. */
const END = T0 + 12 * 60_000;
let wall = END;
let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  mockSecure.set('auth.token', 'test-session-token');
  resetRestDoneCategory();
  wall = END - 60_000;
  jest.spyOn(Date, 'now').mockImplementation(() => wall);
  setClock(() => wall);
  Storage.setItemSync(ACCOUNT_KEY, ACCOUNT);
  Storage.removeItemSync(REST_ACTION_KEY);
  Storage.removeItemSync('gym.restNotifId');
  clearDraft();
  for (const m of Object.values(notif)) if (typeof m === 'function' && 'mockClear' in m) m.mockClear();
  api.apiFetch.mockClear();
  fetchSpy = jest.spyOn(globalThis, 'fetch' as never).mockImplementation((() => Promise.reject(new Error('no network'))) as never);
});
afterEach(() => {
  setClock(null);
  jest.restoreAllMocks();
  clearDraft();
  Storage.removeItemSync(ACCOUNT_KEY);
});

/** Leg press's first set ticked (as a tap) and its rest running: the draft a "Rest done" is scheduled for. */
function restingDraft(o: Parameters<typeof liveDraft>[0] = {}): GymDraft {
  const d = liveDraft(o);
  const sets = d.exercises['leg-press'].sets;
  const row = sets.findIndex((s) => !s.done);
  const ticked = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], sets: tickSet(sets, row, T0 + 60_000, 0) } } };
  const after = { afterSlot: 'leg-press' as const, afterIndex: slotOrder(ticked).indexOf('leg-press') };
  return { ...ticked, rest: { ...newRest(END - 90_000, restNextLabel(ticked, { endAt: 0, durationMs: 0, nextLabel: '', ...after }), 90, after) } };
}

/** Schedule "Rest done" as the gym day does, and return what the notification carries. */
async function schedule(d: GymDraft): Promise<{ data: Record<string, unknown>; content: Record<string, unknown> }> {
  saveDraft(d);
  await setRestNotification(d.rest!.endAt, 'Rest done', 'Next: Leg press', restActionPlan(d, d.rest!, () => null));
  const content = notif.scheduleNotificationAsync.mock.calls.at(-1)![0].content as Record<string, unknown>;
  return { data: content.data as Record<string, unknown>, content };
}

const press = (data: unknown, o: { category?: string; action?: string; dataString?: boolean } = {}) => ({
  actionIdentifier: o.action ?? LOG_PLANNED_ACTION,
  notification: {
    request: {
      identifier: 'n-1',
      content: { categoryIdentifier: o.category ?? REST_DONE_CATEGORY, ...(o.dataString ? { dataString: JSON.stringify(data) } : { data }) },
    },
  },
});

const doneCount = (d: GymDraft | null) => Object.values(d?.exercises ?? {}).reduce((n, x) => n + x.sets.filter((s) => s.done).length, 0);

describe('what the notification carries', () => {
  it('only { draftClientId, setKey, nonce }: no weight, no reps; the category; title and body as today', async () => {
    const { data, content } = await schedule(restingDraft());
    expect(Object.keys(data).sort()).toEqual(['draftClientId', 'nonce', 'setKey']);
    expect(data.draftClientId).toBe(SESSION);
    expect(data.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(content).toEqual({ title: 'Rest done', body: 'Next: Leg press', data, categoryIdentifier: REST_DONE_CATEGORY });
    const text = JSON.stringify(content);
    expect(text).not.toMatch(/weight|reps|"100"|:100\b/);
    // The expected values are in kv, under the nonce
    const d = restingDraft();
    const at = plannedNextSet(d, d.rest)!;
    expect(readRestAction()).toMatchObject({ nonce: data.nonce, setKey: data.setKey, weight: setWeight(d.exercises[at.slot], at.row), account: ACCOUNT });
  });

  it('a 128-bit nonce from the secure source, new at every schedule', async () => {
    const a = (await schedule(restingDraft())).data.nonce;
    const b = (await schedule(restingDraft())).data.nonce;
    expect(crypto.getRandomBytes).toHaveBeenCalledWith(16);
    expect(a).not.toBe(b);
  });

  it('no secure random, no account or no set left: "Rest done" as before, without the action', async () => {
    crypto.getRandomBytes.mockImplementationOnce(() => {
      throw new Error('no module');
    });
    let { content } = await schedule(restingDraft());
    expect(content).toEqual({ title: 'Rest done', body: 'Next: Leg press', data: { kind: 'gym-rest' } });
    Storage.removeItemSync(ACCOUNT_KEY);
    ({ content } = await schedule(restingDraft()));
    expect(content.categoryIdentifier).toBeUndefined();
    expect(readRestAction()).toBeNull();
  });

  it('the category: one action, "Log as planned", not opening the app, no unlock flag (Android ignores it)', async () => {
    await schedule(restingDraft());
    const [id, actions] = notif.setNotificationCategoryAsync.mock.calls.at(-1)!;
    expect(id).toBe('gym-rest-done');
    expect(actions).toEqual([{ identifier: 'log-planned', buttonTitle: 'Log as planned', options: { opensAppToForeground: false } }]);
    expect(LOG_PLANNED_OPENS_APP).toBe(false);
  });

  it('the lock screen: nothing makes "Rest done" public, so Android\'s default PRIVATE redacts it (no button) on a secure lock screen', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const { content } = await schedule(restingDraft());
    // The channel sets no lock-screen visibility (an app-created channel can't anyway), so it isn't PUBLIC
    const channel = notif.setNotificationChannelAsync.mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined;
    expect(channel).toBeDefined();
    expect(channel).not.toHaveProperty('lockscreenVisibility');
    // The notification sets none either, nor a public version, and stays on the private gym-timer channel
    expect(Object.keys(content).sort()).toEqual(['body', 'categoryIdentifier', 'data', 'title']);
    const trigger = notif.scheduleNotificationAsync.mock.calls.at(-1)![0].trigger as Record<string, unknown>;
    expect(trigger.channelId).toBe('gym-timer');
    expect(JSON.stringify(notif.scheduleNotificationAsync.mock.calls.at(-1)![0])).not.toMatch(/visibility|PUBLIC/i);
  });

  it('the account key is the account guard\'s', () => {
    expect(ACCOUNT_KEY).toBe(USER_ID_KEY);
  });
});

describe('a press', () => {
  it('ticks the planned set once, as a tap would, and starts the next rest with a new nonce; a second press does nothing', async () => {
    const d = restingDraft();
    const { data } = await schedule(d);
    const at = plannedNextSet(d, d.rest)!;
    wall = END + 5_000;
    expect(await handleRestActionResponse(press(data))).toBe('ticked');
    const after = loadDraft()!;
    // A tap's result: tickSet at the row's weight, now
    const tapped = tickSet(d.exercises[at.slot].sets, at.row, wall, setWeight(d.exercises[at.slot], at.row))[at.row];
    expect(after.exercises[at.slot].sets[at.row]).toEqual({ ...tapped, fromNotification: true });
    // The next rest, as toggleSet starts it: from now, after this slot, a warm-up's shorter rest
    const was = d.exercises[at.slot].sets[at.row];
    const seconds = was.warmup ? warmupRestSeconds(was.step === 2 ? 2 : 1) : 90;
    expect(after.rest).toEqual(newRest(wall, restNextLabel(after, after.rest!), seconds, { afterSlot: at.slot, afterIndex: slotOrder(after).indexOf(at.slot) }));
    // …and "Rest done" for it, with a new nonce
    const next = notif.scheduleNotificationAsync.mock.calls.at(-1)![0].content.data as RestActionData;
    expect(next.nonce).not.toBe(data.nonce);
    expect(readRestAction()?.nonce).toBe(next.nonce);
    expect(notif.dismissNotificationAsync).toHaveBeenCalledWith('n-1');

    expect(await handleRestActionResponse(press(data))).toBe('refused');
    expect(doneCount(loadDraft())).toBe(doneCount(after));
    expect(notif.dismissNotificationAsync).toHaveBeenCalledTimes(2);
  });

  it('reads the background task\'s dataString too', async () => {
    const { data } = await schedule(restingDraft());
    expect(await handleRestActionResponse(press(data, { dataString: true }))).toBe('ticked');
  });

  it('a warm-up rest after a warm-up (shorter), and a warm-up\'s weight from its own row', async () => {
    const d = liveDraft();
    const legSets = d.exercises['leg-press'].sets;
    expect(legSets[0].warmup).toBe(true);
    const r = newRest(END - 60_000, 'Leg press', 60, { afterSlot: 'leg-press', afterIndex: 0 });
    // Nothing ticked yet: the first warm-up is next
    expect(plannedNextSet({ ...d, rest: r }, r)).toEqual({ slot: 'leg-press', row: 0 });
    const { data } = await schedule({ ...d, rest: r });
    expect(data.setKey).toBe('leg-press:w1');
    expect(await handleRestActionResponse(press(data))).toBe('ticked');
    expect(loadDraft()!.rest!.durationMs).toBeLessThan(90_000);
  });

  it('a warm-up following the lift (plates unknown in the background) is not offered there', () => {
    const d = liveDraft();
    const r = newRest(END - 60_000, 'Leg press', 60, { afterSlot: 'leg-press', afterIndex: 0 });
    expect(restActionPlan({ ...d, rest: r }, r)).toBeNull();
    expect(restActionPlan({ ...d, rest: r }, r, () => null)).not.toBeNull();
  });
});

describe('refused, silently', () => {
  async function refused(change: (d: GymDraft, data: RestActionData) => unknown) {
    const d = restingDraft();
    const { data } = await schedule(d);
    const before = loadDraft();
    const resp = (await change(d, data as unknown as RestActionData)) ?? press(data);
    const out = await handleRestActionResponse(resp);
    expect(out).not.toBe('ticked');
    return { before, after: loadDraft() };
  }

  it('stale: more than the rest\'s length plus 10 minutes after its end', async () => {
    const { before, after } = await refused(() => {
      wall = END + 90_000 + STALE_GRACE_MS + 1;
    });
    expect(after).toEqual(before);
  });

  it('…but not just inside it', async () => {
    const d = restingDraft();
    const { data } = await schedule(d);
    wall = END + 90_000 + STALE_GRACE_MS;
    expect(await handleRestActionResponse(press(data))).toBe('ticked');
  });

  it("the stale limit is Security's 10 minutes, in minutes: past the rest's end plus its length, 10 min ticks, 10 min 1 s and 11 min don't", async () => {
    // Literal minutes, not STALE_GRACE_MS: a longer grace (60 min) fails here. The rest is 90 s and
    // ends at END (restingDraft), so the limit is END + 90 s + 10 min.
    const rest = 90_000;
    const pressAt = async (at: number) => {
      wall = END - 60_000;
      clearDraft();
      const { data } = await schedule(restingDraft());
      wall = at;
      return handleRestActionResponse(press(data));
    };
    expect(await pressAt(END + rest + 10 * 60_000 - 1_000)).toBe('ticked');
    expect(await pressAt(END + rest + 10 * 60_000)).toBe('ticked');
    expect(await pressAt(END + rest + 10 * 60_000 + 1_000)).toBe('refused');
    expect(doneCount(loadDraft())).toBe(doneCount(restingDraft()));
    expect(await pressAt(END + rest + 11 * 60_000)).toBe('refused');
    expect(doneCount(loadDraft())).toBe(doneCount(restingDraft()));
  });

  it('a changed plan: the set\'s reps, its own weight, the lift\'s weight, a swap', async () => {
    const at = plannedNextSet(restingDraft(), restingDraft().rest)!;
    const edits: ((d: GymDraft) => GymDraft)[] = [
      (d) => ({ ...d, exercises: { ...d.exercises, [at.slot]: { ...d.exercises[at.slot], sets: d.exercises[at.slot].sets.map((s, i) => (i === at.row ? { ...s, reps: s.reps + 1 } : s)) } } }),
      (d) => ({ ...d, exercises: { ...d.exercises, [at.slot]: { ...d.exercises[at.slot], sets: d.exercises[at.slot].sets.map((s, i) => (i === at.row ? { ...s, weight: 105, adjusted: true as const } : s)) } } }),
      (d) => ({ ...d, exercises: { ...d.exercises, [at.slot]: { ...d.exercises[at.slot], weightText: '110' } } }),
      (d) => ({ ...d, exercises: { ...d.exercises, [at.slot]: { ...d.exercises[at.slot], exercise: 'hack-squat', status: 'swap' as const } } }),
    ];
    for (const edit of edits) {
      const { after } = await refused((d) => saveDraft(edit(loadDraft()!)));
      expect(doneCount(after)).toBe(doneCount(restingDraft()));
    }
  });

  it('the set is done already (ticked on the phone since)', async () => {
    await refused((d) => {
      const at = plannedNextSet(d, d.rest)!;
      const x = loadDraft()!;
      saveDraft({ ...x, exercises: { ...x.exercises, [at.slot]: { ...x.exercises[at.slot], sets: tickSet(x.exercises[at.slot].sets, at.row, wall, 75) } } });
    });
  });

  it('the set is gone (a working set removed: its key names no row)', async () => {
    await refused((d) => {
      const at = plannedNextSet(d, d.rest)!;
      const x = loadDraft()!;
      saveDraft({ ...x, exercises: { ...x.exercises, [at.slot]: { ...x.exercises[at.slot], sets: x.exercises[at.slot].sets.filter((_, i) => i !== at.row) } } });
    });
  });

  it('the draft was discarded or finished: nothing, and no draft is made', async () => {
    await refused(() => {
      Storage.removeItemSync(DRAFT_KEY);
    });
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    // clearDraft (finish, discard) takes the binding too
    const { data } = await schedule(restingDraft());
    clearDraft();
    expect(readRestAction()).toBeNull();
    expect(await handleRestActionResponse(press(data))).toBe('refused');
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it('another session\'s draft (the same id in the notification can\'t name it)', async () => {
    await refused(() => saveDraft(restingDraft({ clientId: OTHER_SESSION })));
  });

  it('signed out (the same account\'s draft still here): refused, and the nonce is used up', async () => {
    const d = restingDraft();
    const { data } = await schedule(d);
    mockSecure.delete('auth.token');
    expect(await handleRestActionResponse(press(data))).toBe('refused');
    expect(readRestAction()).toBeNull();
    expect(notif.dismissNotificationAsync).toHaveBeenCalledWith('n-1');
    // Signed back in: that notification is still dead
    mockSecure.set('auth.token', 'test-session-token');
    expect(await handleRestActionResponse(press(data))).toBe('refused');
    expect(doneCount(loadDraft())).toBe(doneCount(d));
  });

  it('every sign-out cancels the pending "Rest done" and clears its nonce: no button on a signed-out phone; the draft stays', async () => {
    const { data } = await schedule(restingDraft());
    expect(readRestAction()).not.toBeNull();
    notif.cancelScheduledNotificationAsync.mockClear();
    notif.dismissNotificationAsync.mockClear();
    await clearLocalSession();
    expect(readRestAction()).toBeNull();
    await setRestNotification(null); // the chain step that cancelled it has run
    await Promise.resolve();
    // Cancelled if still to come, and taken off the shade if already shown
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('n-1');
    expect(notif.dismissNotificationAsync).toHaveBeenCalledWith('n-1');
    expect(loadDraft()?.clientId).toBe(SESSION);
    mockSecure.set('auth.token', 'test-session-token');
    expect(await handleRestActionResponse(press(data))).toBe('refused');
  });

  it('the token key is the API client\'s', () => {
    expect(TOKEN_KEY).toBe(AUTH_TOKEN_KEY);
  });

  it('another account signed in (and its wipe clears the binding)', async () => {
    await refused(() => Storage.setItemSync(ACCOUNT_KEY, 'u-account-2'));
    const { data } = await schedule(restingDraft());
    clearGymAccountState();
    expect(readRestAction()).toBeNull();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(await handleRestActionResponse(press(data))).toBe('refused');
  });

  it('a rescheduled rest (+30 s, −15 s): the old nonce is dead, the new one works', async () => {
    const d = restingDraft();
    const { data: old } = await schedule(d);
    const moved = { ...d, rest: { ...d.rest!, endAt: d.rest!.endAt + 30_000, durationMs: d.rest!.durationMs + 30_000 } };
    const { data: fresh } = await schedule(moved);
    expect(fresh.nonce).not.toBe(old.nonce);
    expect(await handleRestActionResponse(press(old))).toBe('refused');
    expect(await handleRestActionResponse(press(fresh))).toBe('ticked');
  });

  it('an account wipe (clearGymAccountState) leaves no gym.restAction in kv, whatever else is there', async () => {
    await schedule(restingDraft());
    expect(Storage.getItemSync(REST_ACTION_KEY)).not.toBeNull();
    clearGymAccountState();
    expect(Storage.getItemSync(REST_ACTION_KEY)).toBeNull();
    // A binding left without its draft (no draft to clear) goes too
    await schedule(restingDraft());
    Storage.removeItemSync(DRAFT_KEY);
    clearGymAccountState();
    expect(Storage.getItemSync(REST_ACTION_KEY)).toBeNull();
  });

  it('M17: a schedule that fails after arming leaves no armed nonce', async () => {
    const d = restingDraft();
    saveDraft(d);
    crypto.getRandomBytes.mockClear();
    notif.scheduleNotificationAsync.mockRejectedValueOnce(new Error('no alarm'));
    await setRestNotification(d.rest!.endAt, 'Rest done', 'Next: Leg press', restActionPlan(d, d.rest!, () => null));
    // It was armed (a nonce made) before the schedule threw…
    expect(crypto.getRandomBytes).toHaveBeenCalledWith(16);
    // …and nothing outlives the failure
    expect(Storage.getItemSync(REST_ACTION_KEY)).toBeNull();
    expect(Storage.getItemSync('gym.restNotifId')).toBeNull();
    // The next schedule works as before
    const { data } = await schedule(d);
    expect(readRestAction()?.nonce).toBe(data.nonce);
  });

  it('a cancelled, skipped or ended rest (setRestNotification(null)): cleared at once', async () => {
    const { data } = await schedule(restingDraft());
    void setRestNotification(null);
    expect(readRestAction()).toBeNull();
    expect(await handleRestActionResponse(press(data))).toBe('refused');
  });

  it('a refused press still uses the nonce up: putting the plan back doesn\'t revive it', async () => {
    const d = restingDraft();
    const { data } = await schedule(d);
    const at = plannedNextSet(d, d.rest)!;
    const bump = (by: number) => {
      const x = loadDraft()!;
      saveDraft({ ...x, exercises: { ...x.exercises, [at.slot]: { ...x.exercises[at.slot], sets: x.exercises[at.slot].sets.map((s, i) => (i === at.row ? { ...s, reps: s.reps + by } : s)) } } });
    };
    bump(1);
    expect(await handleRestActionResponse(press(data))).toBe('refused');
    expect(readRestAction()).toBeNull();
    bump(-1);
    expect(await handleRestActionResponse(press(data))).toBe('refused');
    expect(doneCount(loadDraft())).toBe(doneCount(d));
  });

  it('the pure check refuses another nonce on its own (logPlannedTick)', async () => {
    const d = restingDraft();
    const { data } = await schedule(d);
    const p = readRestAction()!;
    const ctx = { now: wall, wallNow: wall, account: ACCOUNT, signedIn: true };
    expect(logPlannedTick(loadDraft(), p, data as unknown as RestActionData, ctx)).not.toBeNull();
    expect(logPlannedTick(loadDraft(), p, { ...(data as unknown as RestActionData), nonce: 'f'.repeat(32) }, ctx)).toBeNull();
    expect(logPlannedTick(loadDraft(), { ...p, nonce: 'f'.repeat(32) }, { ...(data as unknown as RestActionData), nonce: 'f'.repeat(32) }, ctx)).not.toBeNull();
  });

  it('a forged nonce or set key', async () => {
    await refused((_d, data) => press({ ...data, nonce: '0'.repeat(32) }));
    await refused((_d, data) => press({ ...data, setKey: 'leg-press:s9' }));
    await refused((_d, data) => press({ ...data, draftClientId: OTHER_SESSION }));
  });

  it('never makes a request, never logs ids or numbers', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { data } = await schedule(restingDraft());
    await handleRestActionResponse(press(data));
    await handleRestActionResponse(press(data));
    Storage.removeItemSync(DRAFT_KEY);
    await handleRestActionResponse(press(data));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(api.apiFetch).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('other notifications are left alone', () => {
  it.each([
    ['another category', { category: 'reminder' }],
    ['a plain tap (the default action)', { action: 'expo.modules.notifications.actions.DEFAULT' }],
    ['another action', { action: 'snooze' }],
  ])('%s: ignored, not dismissed, nothing ticked', async (_name, o) => {
    const { data } = await schedule(restingDraft());
    expect(await handleRestActionResponse(press(data, o))).toBe('ignored');
    expect(notif.dismissNotificationAsync).not.toHaveBeenCalled();
    expect(readRestAction()?.nonce).toBe(data.nonce);
    expect(doneCount(loadDraft())).toBe(doneCount(restingDraft()));
  });

  it('a received notification (no action) and junk', async () => {
    expect(await handleRestActionResponse({ notification: { request: { content: { data: {} } } } })).toBe('ignored');
    expect(await handleRestActionResponse(null)).toBe('ignored');
    expect(await handleRestActionResponse('x')).toBe('ignored');
  });
});

describe('the set it names', () => {
  it('is the card the rest bar names next, and its first set not done (warm-ups first)', () => {
    const d = restingDraft();
    const at = plannedNextSet(d, d.rest)!;
    expect(slotName(d, at.slot)).toBe(restNextLabel(d, d.rest!));
    const sets = d.exercises[at.slot].sets;
    expect(at.row).toBe(sets.findIndex((s) => !s.done));
    expect(setKeyOf(at.slot, sets[at.row])).toMatch(/^leg-press:(w[12]|s1)$/);
  });

  it('#620: a lift whose working sets are all done is passed over, whatever its warm-ups', () => {
    const d = liveDraft();
    const leg = d.exercises['leg-press'];
    const sets = leg.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T0 }));
    expect(sets.some((s) => s.warmup && !s.done)).toBe(true);
    const x = { ...d, exercises: { ...d.exercises, 'leg-press': { ...leg, sets } } };
    const r = newRest(END - 90_000, '', 90, { afterSlot: 'leg-press', afterIndex: 0 });
    const at = plannedNextSet(x, r)!;
    expect(at.slot).not.toBe('leg-press');
    expect(slotName(x, at.slot)).toBe(restNextLabel(x, r));
  });

  it('nothing left: no set, no action', () => {
    const d = liveDraft();
    const ex = Object.fromEntries(Object.entries(d.exercises).map(([k, v]) => [k, { ...v, sets: v.sets.map((s) => ({ ...s, done: true, doneAt: T0 })) }]));
    const x = { ...d, exercises: ex as GymDraft['exercises'] };
    const r = newRest(END - 90_000, '', 90, { afterSlot: 'shoulder-press', afterIndex: 5 });
    expect(plannedNextSet(x, r)).toBeNull();
    expect(restActionPlan(x, r, () => null)).toBeNull();
  });
});

describe('device-only', () => {
  it('the nonce, the expected values and fromNotification are never in toSessionInput or the outbox', async () => {
    const { data } = await schedule(restingDraft());
    await handleRestActionResponse(press(data));
    const d = loadDraft()!;
    expect(d.notif?.ticks).toHaveLength(1);
    const input = toSessionInput(d, wall);
    const db = createDb('memory');
    saveSession(db, input);
    const pending = readRestAction()!;
    for (const text of [JSON.stringify(input), JSON.stringify(listOps(db))]) {
      expect(text).not.toContain('fromNotification');
      expect(text).not.toContain('notif');
      expect(text).not.toContain(data.nonce as string);
      expect(text).not.toContain(pending.nonce);
      expect(text).not.toContain('restSeconds');
    }
  });

  it('a stored draft keeps the tag and the ticks; bad ones are dropped, never the draft', async () => {
    const { data } = await schedule(restingDraft());
    await handleRestActionResponse(press(data));
    const raw = JSON.parse(Storage.getItemSync(DRAFT_KEY)!);
    expect(loadDraft()!.notif!.seq).toBe(1);
    raw.notif.ticks.push({ id: 1 });
    raw.exercises['leg-press'].sets[0].fromNotification = 'yes';
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(raw));
    const d = loadDraft()!;
    expect(d.notif!.ticks).toHaveLength(1);
    expect(d.exercises['leg-press'].sets[0].fromNotification).toBeUndefined();
  });
});

describe('the toast\'s Undo (pure)', () => {
  it('unticks the set and ends the rest it started, only while unchanged', async () => {
    const { data } = await schedule(restingDraft());
    await handleRestActionResponse(press(data));
    const d = loadDraft()!;
    const ids = unshownNotifTicks(d);
    expect(ids).toEqual([data.nonce]);
    const undone = undoNotifTicks(d, ids);
    expect(doneCount(undone)).toBe(doneCount(restingDraft()));
    expect(undone.rest).toBeNull();
    expect(undoNotifTicks(undone, ids)).toBe(undone);
  });
});

describe('the open gym day takes a stored tick over (adoptStoredTicks)', () => {
  const withSeq = (d: GymDraft, seq: number, reps?: number): GymDraft => ({
    ...d,
    notif: { seq, ticks: [] },
    ...(reps === undefined ? {} : { exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], sets: d.exercises['leg-press'].sets.map((s) => ({ ...s, reps })) } } }),
  });

  it('only when the stored draft is ahead: the same seq is not adopted (the screen\'s own edits stay)', () => {
    const mem = withSeq(restingDraft(), 2, 7);
    // Same session, same notification count, different sets (the screen edited since): not adopted
    expect(adoptStoredTicks(mem, withSeq(restingDraft(), 2, 12))).toBeNull();
    expect(adoptStoredTicks(withSeq(restingDraft(), 0), restingDraft())).toBeNull();
    // A press since (the count ahead): adopted
    const ahead = withSeq(restingDraft(), 3, 12);
    expect(adoptStoredTicks(mem, ahead)).toBe(ahead);
    expect(adoptStoredTicks(restingDraft(), withSeq(restingDraft(), 1))).not.toBeNull();
    // Behind, another session, or nothing stored: not adopted
    expect(adoptStoredTicks(mem, withSeq(restingDraft(), 1, 12))).toBeNull();
    expect(adoptStoredTicks(mem, withSeq(restingDraft({ clientId: OTHER_SESSION }), 5))).toBeNull();
    expect(adoptStoredTicks(mem, null)).toBeNull();
  });
});

describe('the fallback (the action opens the app)', () => {
  it('the response it was opened with is handled once; a plain tap never ticks', async () => {
    const { data } = await schedule(restingDraft());
    notif.getLastNotificationResponseAsync.mockResolvedValueOnce(press(data, { action: 'expo.modules.notifications.actions.DEFAULT' }));
    expect(await handleLastRestActionResponse()).toBe('ignored');
    expect(doneCount(loadDraft())).toBe(doneCount(restingDraft()));
    notif.getLastNotificationResponseAsync.mockResolvedValueOnce(press(data));
    expect(await handleLastRestActionResponse()).toBe('ticked');
    expect(notif.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
  });
});

describe('the background task', () => {
  it('is defined at module scope and registered with expo-notifications; the listener is installed', () => {
    jest.isolateModules(() => {
      const tm = jest.requireMock<{ defineTask: jest.Mock }>('expo-task-manager');
      tm.defineTask.mockClear();
      const { LOG_PLANNED_TASK } = jest.requireActual<typeof import('../restActionTask')>('../restActionTask');
      expect(tm.defineTask).toHaveBeenCalledWith(LOG_PLANNED_TASK, expect.any(Function));
      expect(notif.registerTaskAsync).toHaveBeenCalledWith(LOG_PLANNED_TASK);
      expect(notif.addNotificationResponseReceivedListener).toHaveBeenCalled();
    });
  });

  it('the task body runs the same handler and ignores everything else', async () => {
    const { logPlannedTask } = jest.requireActual<typeof import('../restActionTask')>('../restActionTask');
    const { data } = await schedule(restingDraft());
    await logPlannedTask({ data: press(data, { category: 'other' }) });
    expect(doneCount(loadDraft())).toBe(doneCount(restingDraft()));
    await logPlannedTask({ data: press(data, { dataString: true }) });
    expect(doneCount(loadDraft())).toBe(doneCount(restingDraft()) + 1);
  });
});
