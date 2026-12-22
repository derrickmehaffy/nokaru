/**
 * The reminder budget (docs/reference/reminder-budget.md, #495; PM 2026-12-02): at most 3 reminders
 * a day, one per window (morning, afternoon, evening), combined when several fall in one; quiet
 * hours; every reminder off until turned on; skipped when already done; one channel per kind; a new
 * one in a window replaces the last; "Fewer reminders?" after 3 ignored in a row; never shown while
 * the app is open; gym and rest notifications keep the gym's own foreground behaviour.
 */
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import { setClock } from '@/data/clock';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { createDb, type Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { markDayOff } from '@/features/dayoff/data';
import { foregroundBehavior, REST_KIND } from '@/features/gym/notify';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { reminderTitle } from '../copy';
import {
  answerOffer,
  CHANNELS,
  clearReminders,
  installReminderHandling,
  isReminder,
  noteFired,
  pendingOffer,
  REMINDER_KIND,
  reminderAwareBehavior,
  syncReminders,
  windowId,
} from '../notify';
import { DEFAULT_PREFS, parsePrefs, REMINDERS_KEY, reloadReminderPrefs, setQuietHours, setReminderPref, setWindowTime, useReminderPrefs, windowTimes, type ReminderPrefs } from '../prefs';
import { ReminderSync, RESYNC_MS } from '../ReminderSync';
import { RemindersRows } from '../RemindersRows';
import { isQuiet, phoneDate, planWindows, type TodayFacts } from '../schedule';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async (r: { identifier?: string }) => r.identifier ?? 'x'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => undefined),
  dismissNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  clearLastNotificationResponseAsync: jest.fn(async () => undefined),
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
}));

const N = Notifications as jest.Mocked<typeof Notifications>;
/** Phone-local wall time. 2026-11-25 is a Wednesday; 2026-11-30 a Monday. */
const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const none: TodayFacts = { logged: false, lastDrinkAt: null, weighed: false, trained: false };
const prefsWith = (patch: Partial<ReminderPrefs>): ReminderPrefs => ({ ...DEFAULT_PREFS, ...patch });
const opts = { checkinEnabled: true };
let db: Db;
let nowMs: number;
let n = 0;

async function meal(date: string) {
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    op: 'create',
    payload: { eatenAt: `${date}T12:00:00.000Z`, localDate: date, slot: 'lunch', description: 'x', calories: 400, proteinG: 30, source: 'manual' },
  });
}
type Req = { identifier: string; content: { title: string; data: { window: string; kinds: string[]; url: string } }; trigger: { date: number; channelId: string } };
const scheduled = () => N.scheduleNotificationAsync.mock.calls.map((c) => c[0] as unknown as Req);

beforeEach(() => {
  jest.clearAllMocks();
  N.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true } as never);
  for (const k of [REMINDERS_KEY, 'reminders.pending', 'reminders.ignored', 'reminders.offer', 'reminders.tapped']) Storage.removeItemSync(k);
  reloadReminderPrefs();
  nowMs = local(2026, 11, 25, 6); // Wednesday 06:00
  setClock(() => nowMs);
  db = createDb('memory');
});
afterEach(() => setClock(null));

describe('the planner', () => {
  it('everything off by default: nothing at all', () => {
    expect(planWindows(nowMs, DEFAULT_PREFS, none, opts)).toEqual([]);
  });

  it('one per window at its time; several due in one window come as one, the leading kind first', () => {
    const p = prefsWith({ water: { on: true, windows: ['morning', 'afternoon', 'evening'] }, weighIn: { on: true }, evening: { on: true } });
    expect(planWindows(nowMs, p, none, opts)).toEqual([
      { window: 'morning', at: local(2026, 11, 25, 8), kinds: ['weighIn', 'water'] },
      { window: 'afternoon', at: local(2026, 11, 25, 14), kinds: ['water'] },
      { window: 'evening', at: local(2026, 11, 25, 20), kinds: ['evening', 'water'] },
    ]);
  });

  it('the owner’s worst case, everything on: still 3 notifications a day', () => {
    const p = prefsWith({ water: { on: true, windows: ['morning', 'afternoon', 'evening'] }, weighIn: { on: true }, evening: { on: true }, gym: { on: true, window: 'morning', days: [3] }, checkin: { on: true, window: 'morning' } });
    expect(planWindows(nowMs, p, none, opts)).toHaveLength(3);
  });

  it('a planned break is quiet: nothing on its days, and the next window after it (pauses.md §3c)', () => {
    const p = prefsWith({ water: { on: true, windows: ['morning'] }, weighIn: { on: true }, evening: { on: true } });
    const onBreak: TodayFacts = { ...none, pausedDates: ['2026-11-25', '2026-11-26', '2026-11-27'] };
    expect(planWindows(nowMs, p, onBreak, opts).map((x) => [x.window, phoneDate(x.at)])).toEqual([
      ['morning', '2026-11-28'],
      ['evening', '2026-11-28'],
    ]);
  });

  it('skips what is done today: logged, a drink within the hour, weighed, trained', () => {
    const p = prefsWith({ water: { on: true, windows: ['morning'] }, weighIn: { on: true }, evening: { on: true }, gym: { on: true, window: 'afternoon', days: [3, 4] } });
    nowMs = local(2026, 11, 25, 7, 30);
    const done = { logged: true, lastDrinkAt: local(2026, 11, 25, 7, 15), weighed: true, trained: true };
    const plan = planWindows(nowMs, p, done, opts);
    // Today's are skipped, so each window's next is tomorrow (gym: Thursday is a chosen day)
    expect(plan.map((x) => [x.window, phoneDate(x.at), x.kinds])).toEqual([
      ['morning', '2026-11-26', ['weighIn', 'water']],
      ['afternoon', '2026-11-26', ['gym']],
      ['evening', '2026-11-26', ['evening']],
    ]);
    // A drink more than an hour before doesn't skip
    expect(planWindows(nowMs, p, { ...none, lastDrinkAt: local(2026, 11, 25, 6, 30) }, opts)[0]).toMatchObject({ at: local(2026, 11, 25, 8), kinds: ['weighIn', 'water'] });
  });

  it('the Monday check-in on Mondays only, up to 8 days ahead; and only while the check-in exists', () => {
    const p = prefsWith({ checkin: { on: true, window: 'morning' } });
    expect(planWindows(nowMs, p, none, opts)).toEqual([{ window: 'morning', at: local(2026, 11, 30, 8), kinds: ['checkin'] }]);
    expect(planWindows(nowMs, p, none, { checkinEnabled: false })).toEqual([]);
  });

  it('gym day only on its chosen weekdays', () => {
    const p = prefsWith({ gym: { on: true, window: 'evening', days: [5] } });
    expect(planWindows(nowMs, p, none, opts)).toEqual([{ window: 'evening', at: local(2026, 11, 27, 20), kinds: ['gym'] }]);
  });

  it('quiet hours: a window whose time is quiet never fires (and quiet can cross midnight)', () => {
    expect(isQuiet('22:00', DEFAULT_PREFS.quiet)).toBe(true);
    expect(isQuiet('06:59', DEFAULT_PREFS.quiet)).toBe(true);
    expect(isQuiet('07:00', DEFAULT_PREFS.quiet)).toBe(false);
    const p = prefsWith({ evening: { on: true }, quiet: { from: '19:00', to: '07:00' } });
    expect(planWindows(nowMs, p, none, opts)).toEqual([]);
  });

  it('keeps the wall time across a DST change and a month end', () => {
    const p = prefsWith({ evening: { on: true } });
    nowMs = local(2026, 11, 1, 21); // past tonight's 20:00, the night US DST ends
    expect(planWindows(nowMs, p, none, opts)[0].at).toBe(local(2026, 11, 2, 20));
    nowMs = local(2026, 11, 30, 21);
    expect(planWindows(nowMs, p, none, opts)[0].at).toBe(local(2026, 12, 1, 20));
  });
});

describe('prefs', () => {
  it('everything off by default; windows at 8:00 AM, 2:00 PM and 8:00 PM; quiet 9:30 PM to 7:00 AM', () => {
    expect(useReminderPrefs.getState().prefs).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS.times).toEqual({ morning: '08:00', afternoon: '14:00', evening: '20:00' });
    expect(DEFAULT_PREFS.quiet).toEqual({ from: '21:30', to: '07:00' });
    for (const k of ['evening', 'checkin', 'water', 'weighIn', 'gym', 'waist', 'photos'] as const) expect(DEFAULT_PREFS[k].on).toBe(false);
  });

  it('carries over the old shape: on/off kept, the evening time when it fits, the check-in’s window', () => {
    const old = JSON.stringify({ evening: { on: true, time: '19:30' }, checkin: { on: true, time: '13:15' }, water: { on: true, from: '09:00', to: '21:00' } });
    expect(parsePrefs(old)).toMatchObject({
      times: { morning: '08:00', afternoon: '13:15', evening: '19:30' },
      evening: { on: true },
      checkin: { on: true, window: 'afternoon' },
      water: { on: true, windows: ['morning', 'afternoon', 'evening'] },
    });
    // An old time outside every window keeps the default
    expect(parsePrefs(JSON.stringify({ evening: { on: true, time: '22:30' } })).times.evening).toBe('20:00');
  });

  it('a bad stored value falls back field by field', () => {
    expect(parsePrefs('{not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ times: { morning: '13:00' }, quiet: { from: '22:00', to: '22:00' }, gym: { on: true, window: 'night', days: [9] } }))).toMatchObject({
      times: { morning: '08:00' },
      quiet: DEFAULT_PREFS.quiet,
      gym: { on: true, window: 'morning', days: [1, 3, 5] },
    });
  });

  it('no window time is in the default quiet hours (QA 2 on #501: 9:30 PM silently never fired)', () => {
    for (const w of ['morning', 'afternoon', 'evening'] as const) for (const time of windowTimes(w)) expect([w, time, isQuiet(time, DEFAULT_PREFS.quiet)]).toEqual([w, time, false]);
  });

  it('a window time outside its window, empty water windows or gym days, and same-time quiet hours are refused', () => {
    expect(setWindowTime('morning', '12:00').times.morning).toBe('08:00');
    expect(setWindowTime('morning', '10:45').times.morning).toBe('10:45');
    expect(setReminderPref('water', { windows: [] }).water.windows).toHaveLength(3);
    expect(setReminderPref('gym', { days: [] }).gym.days).toEqual([1, 3, 5]);
    expect(setQuietHours({ from: '07:00' }).quiet).toEqual(DEFAULT_PREFS.quiet);
    expect(JSON.parse(Storage.getItemSync(REMINDERS_KEY) as string).times.morning).toBe('10:45');
  });

  it('a combined title asks one question; single ones keep their own words; never a value', () => {
    expect(reminderTitle(['water'])).toBe('Time for some water?');
    expect(reminderTitle(['weighIn', 'water'])).toBe('Time for a weigh-in and some water?');
    expect(reminderTitle(['checkin', 'gym', 'water'])).toBe('Time for your weekly check-in, today’s workout and some water?');
    for (const t of [reminderTitle(['evening', 'weighIn', 'gym', 'water'])]) expect(t).not.toMatch(/\d|kg|lb|ml|oz|streak/);
  });
});

describe('syncReminders', () => {
  it('nothing while everything is off', async () => {
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('one notification per window, by its own identifier, on the leading kind’s channel; water’s channel is quiet', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    setReminderPref('water', { on: true });
    setReminderPref('weighIn', { on: true });
    await syncReminders(db, () => nowMs);
    expect(scheduled().map((r) => [r.identifier, r.content.title, r.trigger.channelId, r.trigger.date])).toEqual([
      ['reminder-morning', 'Time for a weigh-in and some water?', CHANNELS.weighIn.id, local(2026, 11, 25, 8)],
      ['reminder-afternoon', 'Time for some water?', CHANNELS.water.id, local(2026, 11, 25, 14)],
      ['reminder-evening', 'Time for some water?', CHANNELS.water.id, local(2026, 11, 25, 20)],
    ]);
    const lowChannels = N.setNotificationChannelAsync.mock.calls.filter((c) => (c[1] as { importance: number }).importance === 2).map((c) => c[0]);
    expect(lowChannels).toEqual([CHANNELS.water.id]);
    // Every kind's channel exists from the start, Gym day included (QA 2 on #501)
    expect(N.setNotificationChannelAsync.mock.calls.map((c) => c[0]).sort()).toEqual(Object.values(CHANNELS).map((c) => c.id).sort());
    (Platform as { OS: string }).OS = os;
  });

  it('re-syncing with nothing changed schedules nothing new; a meal moves tonight’s evening check to tomorrow under the same identifier', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    await meal(phoneDate(nowMs));
    await syncReminders(db, () => nowMs);
    expect(scheduled().map((r) => [r.identifier, r.trigger.date])).toEqual([
      [windowId('evening'), local(2026, 11, 25, 20)],
      [windowId('evening'), local(2026, 11, 26, 20)],
    ]);
  });

  it('a day off counts as logged; turning it off or losing the permission cancels the window', async () => {
    setReminderPref('evening', { on: true });
    await markDayOff(db, phoneDate(nowMs));
    await syncReminders(db, () => nowMs);
    expect(scheduled()[0].trigger.date).toBe(local(2026, 11, 26, 20));
    setReminderPref('evening', { on: false });
    await syncReminders(db, () => nowMs);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledWith(windowId('evening'));
    setReminderPref('evening', { on: true });
    N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    jest.clearAllMocks();
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('the check-in leads to /checkin; the rest to Today', async () => {
    setReminderPref('checkin', { on: true });
    setReminderPref('water', { on: true, windows: ['morning'] });
    nowMs = local(2026, 11, 30, 6); // Monday
    await syncReminders(db, () => nowMs);
    expect(scheduled()[0].content).toMatchObject({ title: 'Time for your weekly check-in and some water?', data: { kind: REMINDER_KIND, url: '/checkin', kinds: ['checkin', 'water'] } });
  });

  it('cancels what the app scheduled before the budget', async () => {
    Storage.setItemSync('reminders.pending', JSON.stringify({ evening: { id: 'old-1', at: 'x' }, checkin: { id: 'old-2', at: '09:00' }, water: { id: 'old-3', at: 'y' } }));
    await syncReminders(db, () => nowMs);
    for (const id of ['old-1', 'old-2', 'old-3']) expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledWith(id);
  });

  it('clearReminders (sign-out, account wipe): everything cancelled and off again', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    clearReminders();
    expect(N.cancelAllScheduledNotificationsAsync).toHaveBeenCalled();
    expect(useReminderPrefs.getState().prefs).toEqual(DEFAULT_PREFS);
    expect(Storage.getItemSync('reminders.pending')).toBeNull();
  });
});

describe('"Fewer reminders?" after 3 ignored in a row', () => {
  const fired = (at: number, kinds: string[]) => ({ evening: { at: new Date(at).toISOString(), kinds } }) as never;

  it('ignored (not tapped, app not opened within 3 h) three times: offered once; seen resets the count', () => {
    const day = (d: number) => local(2026, 11, d, 20);
    noteFired(fired(day(20), ['water']), day(20) + 5 * 3600_000);
    noteFired(fired(day(21), ['water']), day(21) + 5 * 3600_000);
    expect(pendingOffer()).toBeNull();
    // Opened within 3 hours: seen, so the run starts again
    noteFired(fired(day(22), ['water']), day(22) + 3600_000);
    noteFired(fired(day(23), ['water']), day(23) + 5 * 3600_000);
    noteFired(fired(day(24), ['water']), day(24) + 5 * 3600_000);
    expect(pendingOffer()).toBeNull();
    noteFired(fired(day(25), ['water']), day(25) + 5 * 3600_000);
    expect(pendingOffer()).toBe('water');
    answerOffer('water');
    expect(pendingOffer()).toBeNull();
  });

  it('a tapped one counts as seen', () => {
    const at = new Date(local(2026, 11, 20, 20)).toISOString();
    Storage.setItemSync('reminders.tapped', JSON.stringify([`evening@${at}`]));
    for (let i = 0; i < 3; i++) noteFired(fired(local(2026, 11, 20, 20), ['evening']), local(2026, 11, 21, 9));
    expect(pendingOffer()).toBeNull();
  });
});

describe('foreground handling', () => {
  const note = (data: unknown) => ({ request: { content: { data } } });

  it('hides a reminder while the app is open; gym and rest notifications keep the gym’s own behaviour', () => {
    expect(reminderAwareBehavior(note({ kind: REMINDER_KIND }))).toEqual({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false });
    for (const data of [{ kind: REST_KIND }, { kind: 'gym-other' }, undefined, { url: '/' }]) expect(reminderAwareBehavior(note(data))).toEqual(foregroundBehavior(note(data)));
  });

  it('installs the handler, dismisses a reminder that arrives while active, routes a tapped one and notes the tap', async () => {
    const open = jest.fn();
    const uninstall = installReminderHandling(open);
    const received = N.addNotificationReceivedListener.mock.calls[0][0] as (n: unknown) => void;
    const was = AppState.currentState;
    (AppState as { currentState: string }).currentState = 'active';
    received({ request: { identifier: 'reminder-morning', content: { data: { kind: REMINDER_KIND } } } });
    received({ request: { identifier: 'g1', content: { data: { kind: REST_KIND } } } });
    expect(N.dismissNotificationAsync).toHaveBeenCalledTimes(1);
    (AppState as { currentState: unknown }).currentState = was;

    const tapped = N.addNotificationResponseReceivedListener.mock.calls[0][0] as (r: unknown) => void;
    tapped({ notification: { request: { content: { data: { kind: REMINDER_KIND, url: '/checkin', window: 'morning', at: '2026-11-30T08:00:00.000Z' } } } } });
    tapped({ notification: { request: { content: { data: { kind: REMINDER_KIND, url: 'https://evil.example' } } } } });
    tapped({ notification: { request: { content: { data: { kind: REST_KIND, url: '/checkin' } } } } });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('/checkin');
    expect(JSON.parse(Storage.getItemSync('reminders.tapped') as string)).toEqual(['morning@2026-11-30T08:00:00.000Z']);
    expect(isReminder(note({ kind: REMINDER_KIND }))).toBe(true);
    uninstall();
  });
});

describe('Settings › Reminders', () => {
  const renderRows = (setup = false) => render(<ThemeProvider><RemindersRows setup={setup} /></ThemeProvider>);

  it('every reminder off; turning one on asks for the permission then', async () => {
    await renderRows();
    for (const name of [/^Evening check/, /^Monday check-in/, /^Weigh-in/, /^Gym day/]) {
      expect(screen.getByRole('switch', { name })).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
    }
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true } as never);
    await fireEvent.press(screen.getByRole('switch', { name: /^Weigh-in/ }));
    await waitFor(() => expect(N.requestPermissionsAsync).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(useReminderPrefs.getState().prefs.weighIn.on).toBe(true));
    expect(screen.getByText('At most 3 reminders a day, one in each window. Ones due in the same window come together.')).toBeOnTheScreen();
  });

  it('water lives here now (settings audit J): one per chosen window; the last window can’t be removed', async () => {
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: true, canAskAgain: true } as never);
    await renderRows();
    await fireEvent.press(screen.getByTestId('water-reminder'));
    await waitFor(() => expect(useReminderPrefs.getState().prefs.water.on).toBe(true));
    expect(screen.getByText('Around 8:00 AM, 2:00 PM, 8:00 PM · skipped if you just had some')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('water-reminder-afternoon'));
    expect(useReminderPrefs.getState().prefs.water.windows).toEqual(['morning', 'evening']);
    await fireEvent.press(screen.getByTestId('water-reminder-morning'));
    await fireEvent.press(screen.getByTestId('water-reminder-evening'));
    expect(useReminderPrefs.getState().prefs.water.windows).toEqual(['evening']);
    await fireEvent.press(screen.getByTestId('water-reminder-afternoon'));
    expect(useReminderPrefs.getState().prefs.water.windows).toEqual(['afternoon', 'evening']);
  });

  it('not in the setup step', async () => {
    await renderRows(true);
    expect(screen.queryByTestId('water-reminder')).toBeNull();
  });

  it('refused: stays off, and one line says where to turn notifications on', async () => {
    N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    await renderRows();
    await fireEvent.press(screen.getByRole('switch', { name: /^Evening check/ }));
    expect(await screen.findByText('Notifications are off for Nokaru in Android settings.')).toBeOnTheScreen();
    expect(useReminderPrefs.getState().prefs.evening.on).toBe(false);
  });

  it('a window’s time from its own list; the gym day’s days and window', async () => {
    setReminderPref('gym', { on: true });
    await renderRows();
    await fireEvent.press(screen.getByRole('button', { name: 'Change the evening reminder time, now 8:00 PM' }));
    // Outside the window, or inside the default quiet hours (QA 2 on #501)
    expect(screen.queryByRole('radio', { name: '9:30 PM' })).toBeNull();
    await fireEvent.press(await screen.findByRole('radio', { name: '9:15 PM' }));
    expect(useReminderPrefs.getState().prefs.times.evening).toBe('21:15');
    await fireEvent.press(screen.getByTestId('reminder-gym-day-6'));
    await fireEvent.press(screen.getByTestId('reminder-gym-window-evening'));
    expect(useReminderPrefs.getState().prefs.gym).toMatchObject({ days: [1, 3, 5, 6], window: 'evening' });
  });

  it('a window time inside quiet hours says so, and names the reminders it silences', async () => {
    setReminderPref('evening', { on: true });
    setReminderPref('water', { on: true, windows: ['evening'] });
    setQuietHours({ from: '19:00' });
    await renderRows();
    expect(screen.getByTestId('reminder-window-evening-quiet')).toHaveTextContent('In quiet hours: nothing comes then');
    expect(screen.getByTestId('reminder-quiet-affected-evening')).toHaveTextContent('The evening time is in quiet hours, so evening check and water won’t come. Change the time or the quiet hours.');
    expect(screen.queryByTestId('reminder-window-morning-quiet')).toBeNull();
  });

  it('setup shows only the evening check and the check-in, and no quiet hours', async () => {
    await renderRows(true);
    expect(screen.queryByRole('switch', { name: /^Weigh-in/ })).toBeNull();
    expect(screen.queryByTestId('reminder-quiet-from')).toBeNull();
    expect(screen.getByRole('switch', { name: /^Evening check/ })).toBeOnTheScreen();
  });
});

describe('ReminderSync', () => {
  function Root() {
    return (
      <ThemeProvider>
        <DbProvider db={db}>
          <ReminderSync />
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    );
  }

  it('plans on mount, and a meal written later (a log or a sync) moves tonight to tomorrow', async () => {
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
    setReminderPref('evening', { on: true });
    jest.useFakeTimers({ now: nowMs, doNotFake: ['nextTick', 'setImmediate'] });
    await renderRouter({ _layout: Root, index: () => null }, { initialUrl: '/' });
    await waitFor(() => expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1));
    expect(scheduled()[0].trigger.date).toBe(local(2026, 11, 25, 20));
    await act(async () => {
      await meal(phoneDate(nowMs));
      jest.advanceTimersByTime(RESYNC_MS + 10);
    });
    await waitFor(() => expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(2));
    expect(scheduled()[1].trigger.date).toBe(local(2026, 11, 26, 20));
    jest.useRealTimers();
  });

  it('a pending offer is asked once: "One a day" keeps water to one window, never turning it off by itself', async () => {
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
    setReminderPref('water', { on: true });
    Storage.setItemSync('reminders.offer', JSON.stringify('water'));
    await renderRouter({ _layout: Root, index: () => null }, { initialUrl: '/' });
    expect(await screen.findByText('Fewer water reminders?')).toBeOnTheScreen();
    expect(useReminderPrefs.getState().prefs.water.on).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'One a day' }));
    await waitFor(() => expect(useReminderPrefs.getState().prefs.water).toEqual({ on: true, windows: ['morning'] }));
    expect(pendingOffer()).toBeNull();
  });
});
