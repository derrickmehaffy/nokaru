/**
 * Opt-in reminders (phase 3, App B part 2): the evening check (only when nothing is logged) and
 * the Monday check-in. Local notifications only, their own channel, never shown while the app is
 * open, and gym and rest notifications keep the gym's own foreground behaviour.
 */
import { AppState } from 'react-native';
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
import {
  clearReminders,
  installReminderHandling,
  isReminder,
  REMINDER_CHANNEL,
  REMINDER_KIND,
  reminderAwareBehavior,
  syncReminders,
} from '../notify';
import {
  DEFAULT_PREFS,
  parsePrefs,
  REMINDERS_KEY,
  reloadReminderPrefs,
  setReminderPref,
  timeLabel,
  TIME_CHOICES,
  useReminderPrefs,
} from '../prefs';
import { ReminderSync, RESYNC_MS } from '../ReminderSync';
import { RemindersRows } from '../RemindersRows';
import { mondayTrigger, nextEveningAt, phoneDate } from '../schedule';

jest.mock('expo-notifications', () => {
  let n = 0;
  return {
    getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    setNotificationChannelAsync: jest.fn(async () => null),
    scheduleNotificationAsync: jest.fn(async () => `notif-${++n}`),
    cancelScheduledNotificationAsync: jest.fn(async () => undefined),
    dismissNotificationAsync: jest.fn(async () => undefined),
    setNotificationHandler: jest.fn(),
    addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
    addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
    getLastNotificationResponseAsync: jest.fn(async () => null),
    clearLastNotificationResponseAsync: jest.fn(async () => undefined),
    AndroidImportance: { HIGH: 4, DEFAULT: 3 },
    SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
  };
});

const N = Notifications as jest.Mocked<typeof Notifications>;
const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const useReminderPrefsState = () => useReminderPrefs.getState().prefs;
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
const scheduled = () => N.scheduleNotificationAsync.mock.calls.map((c) => c[0] as unknown as { content: { data: { reminder: string } }; trigger: Record<string, unknown> });

beforeEach(() => {
  jest.clearAllMocks();
  N.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true } as never);
  Storage.removeItemSync(REMINDERS_KEY);
  Storage.removeItemSync('reminders.pending');
  reloadReminderPrefs();
  nowMs = local(2026, 11, 25, 12);
  setClock(() => nowMs);
  db = createDb('memory');
});
afterEach(() => setClock(null));

describe('schedule maths (phone-local time)', () => {
  it('today at the time when nothing is logged and it has not passed; otherwise tomorrow', () => {
    const noon = local(2026, 11, 25, 12);
    expect(nextEveningAt(noon, '20:00', false)).toBe(local(2026, 11, 25, 20));
    expect(nextEveningAt(noon, '20:00', true)).toBe(local(2026, 11, 26, 20));
    expect(nextEveningAt(local(2026, 11, 25, 20, 1), '20:00', false)).toBe(local(2026, 11, 26, 20));
    expect(nextEveningAt(local(2026, 11, 25, 20), '20:00', false)).toBe(local(2026, 11, 26, 20));
  });

  it('keeps the wall time across a DST change and a month end', () => {
    for (const [y, mo, d] of [
      [2026, 3, 7],
      [2026, 3, 28],
      [2026, 9, 26],
      [2026, 10, 31],
      [2026, 11, 30],
    ]) {
      const at = new Date(nextEveningAt(local(y, mo, d, 21), '20:00', false));
      expect([at.getHours(), at.getMinutes()]).toEqual([20, 0]);
      expect(phoneDate(at.getTime())).toBe(phoneDate(local(y, mo, d + 1, 12)));
    }
  });

  it('Monday is weekday 2 in expo-notifications (1 is Sunday)', () => {
    expect(mondayTrigger('09:15')).toEqual({ weekday: 2, hour: 9, minute: 15 });
  });
});

describe('prefs', () => {
  it('both off by default, 8:00 PM and Monday 9:00 AM', () => {
    expect(DEFAULT_PREFS).toEqual({
      evening: { on: false, time: '20:00' },
      checkin: { on: false, time: '09:00' },
      water: { on: false, from: '09:00', to: '21:00' },
    });
  });

  it('a bad stored value falls back field by field', () => {
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ evening: { on: true, time: '25:00' }, checkin: { on: 'yes' } }))).toEqual({
      evening: { on: true, time: '20:00' },
      checkin: { on: false, time: '09:00' },
      water: { on: false, from: '09:00', to: '21:00' },
    });
  });

  it('persists to kv and reloads', () => {
    setReminderPref('evening', { on: true, time: '21:30' });
    reloadReminderPrefs();
    expect(parsePrefs(Storage.getItemSync(REMINDERS_KEY))).toMatchObject({ evening: { on: true, time: '21:30' } });
  });

  it('times run 5:00 AM to 11:00 PM in 15-minute steps (nothing at night)', () => {
    expect(TIME_CHOICES[0]).toBe('05:00');
    expect(TIME_CHOICES[TIME_CHOICES.length - 1]).toBe('23:00');
    expect(TIME_CHOICES).toHaveLength(73);
    expect(timeLabel('20:00')).toBe('8:00 PM');
    expect(timeLabel('00:15')).toBe('12:15 AM');
    expect(timeLabel('12:00')).toBe('12:00 PM');
  });
});

describe('syncReminders', () => {
  it('schedules nothing while both are off', async () => {
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('evening on: one notification today at 8:00 PM on the reminders channel, opening Today', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    expect(scheduled()).toEqual([
      {
        content: { title: 'Anything to log today?', data: { kind: REMINDER_KIND, reminder: 'evening', url: '/' } },
        trigger: { type: 'date', date: local(2026, 11, 25, 20), channelId: REMINDER_CHANNEL },
      },
    ]);
  });

  it('re-syncing with nothing changed schedules nothing new (no duplicates)', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(N.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
  });

  it('a meal today moves it to tomorrow, replacing (not adding to) the pending one', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    await meal(phoneDate(nowMs));
    await syncReminders(db, () => nowMs);
    const firstId = await (N.scheduleNotificationAsync.mock.results[0].value as Promise<string>);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledWith(firstId);
    expect(scheduled()[1].trigger.date).toBe(local(2026, 11, 26, 20));
  });

  it('a day off counts as logged: no nudge today', async () => {
    setReminderPref('evening', { on: true });
    await markDayOff(db, phoneDate(nowMs));
    await syncReminders(db, () => nowMs);
    expect(scheduled()[0].trigger.date).toBe(local(2026, 11, 26, 20));
  });

  it('turning it off cancels the pending one', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    setReminderPref('evening', { on: false });
    await syncReminders(db, () => nowMs);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
  });

  it('no permission: nothing is scheduled and a pending one is cancelled', async () => {
    setReminderPref('evening', { on: true });
    await syncReminders(db, () => nowMs);
    N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
  });

  it('Monday check-in: a weekly trigger on Monday at its time, opening the check-in; a new time replaces it', async () => {
    setReminderPref('checkin', { on: true });
    await syncReminders(db, () => nowMs);
    expect(scheduled()[0]).toEqual({
      content: { title: 'Your week is ready to look at.', data: { kind: REMINDER_KIND, reminder: 'checkin', url: '/checkin' } },
      trigger: { type: 'weekly', weekday: 2, hour: 9, minute: 0, channelId: REMINDER_CHANNEL },
    });
    setReminderPref('checkin', { time: '10:30' });
    await syncReminders(db, () => nowMs);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    expect(scheduled()[1].trigger).toMatchObject({ weekday: 2, hour: 10, minute: 30 });
  });
});

describe('clearReminders (sign-out, account wipe)', () => {
  it('cancels what is scheduled and turns both off again', async () => {
    setReminderPref('evening', { on: true, time: '21:00' });
    setReminderPref('checkin', { on: true });
    await syncReminders(db, () => nowMs);
    const ids = await Promise.all(N.scheduleNotificationAsync.mock.results.map((r) => r.value as Promise<string>));
    clearReminders();
    await act(async () => undefined);
    expect(N.cancelScheduledNotificationAsync.mock.calls.map((c) => c[0]).sort()).toEqual([...ids].sort());
    reloadReminderPrefs();
    expect(useReminderPrefsState()).toEqual(DEFAULT_PREFS);
    // Nothing left to cancel or re-schedule afterwards
    await syncReminders(db, () => nowMs);
    expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  });
});

describe('foreground handling', () => {
  const note = (data: unknown) => ({ request: { content: { data } } });

  it('hides a reminder while the app is open', () => {
    expect(reminderAwareBehavior(note({ kind: REMINDER_KIND, reminder: 'evening' }))).toEqual({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
  });

  it("does not swallow gym or rest notifications: they get the gym's own behaviour, unchanged", () => {
    for (const data of [{ kind: REST_KIND }, { kind: 'gym-other' }, undefined, { url: '/' }]) {
      expect(reminderAwareBehavior(note(data))).toEqual(foregroundBehavior(note(data)));
    }
    // The rest notification stays hidden in the app (the screen shows the timer) and others show
    expect(reminderAwareBehavior(note({ kind: REST_KIND })).shouldShowBanner).toBe(false);
    expect(reminderAwareBehavior(note({ kind: 'gym-other' })).shouldShowBanner).toBe(true);
  });

  it('installs the handler, dismisses a reminder that arrives while active, and routes a tapped one', async () => {
    const open = jest.fn();
    const uninstall = installReminderHandling(open);
    const handler = N.setNotificationHandler.mock.calls[0][0] as { handleNotification: (n: unknown) => Promise<unknown> };
    expect(await handler.handleNotification(note({ kind: REST_KIND }))).toEqual(foregroundBehavior(note({ kind: REST_KIND })));

    const received = N.addNotificationReceivedListener.mock.calls[0][0] as (n: unknown) => void;
    const was = AppState.currentState;
    (AppState as { currentState: string }).currentState = 'active';
    received({ request: { identifier: 'r1', content: { data: { kind: REMINDER_KIND } } } });
    received({ request: { identifier: 'g1', content: { data: { kind: REST_KIND } } } });
    expect(N.dismissNotificationAsync).toHaveBeenCalledTimes(1);
    expect(N.dismissNotificationAsync).toHaveBeenCalledWith('r1');
    (AppState as { currentState: unknown }).currentState = was;

    const tapped = N.addNotificationResponseReceivedListener.mock.calls[0][0] as (r: unknown) => void;
    tapped({ notification: { request: { content: { data: { kind: REMINDER_KIND, url: '/checkin' } } } } });
    tapped({ notification: { request: { content: { data: { kind: REMINDER_KIND, url: 'https://evil.example' } } } } });
    tapped({ notification: { request: { content: { data: { kind: REST_KIND, url: '/checkin' } } } } });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('/checkin');
    expect(isReminder(note({ kind: REMINDER_KIND }))).toBe(true);
    uninstall();
  });
});

describe('RemindersRows', () => {
  const renderRows = () => render(<ThemeProvider><RemindersRows /></ThemeProvider>);

  it('two switches, both off; turning one on asks for permission and turns it on', async () => {
    await renderRows();
    const evening = screen.getByRole('switch', { name: 'Evening check, 8:00 PM · only if nothing is logged' });
    expect(evening).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
    expect(screen.getByRole('switch', { name: 'Monday check-in, Mon · 9:00 AM' })).toBeOnTheScreen();
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true } as never);
    await fireEvent.press(evening);
    await waitFor(() => expect(N.requestPermissionsAsync).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /^Evening check/ })).toHaveProp('accessibilityState', expect.objectContaining({ checked: true })),
    );
  });

  it('refused: the switch stays off and one line says where to turn notifications on', async () => {
    N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    await renderRows();
    await fireEvent.press(screen.getByRole('switch', { name: /^Evening check/ }));
    expect(await screen.findByText('Notifications are off for Nokaru in Android settings.')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: /^Evening check/ })).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('changes the time from the list', async () => {
    await renderRows();
    await fireEvent.press(screen.getByRole('button', { name: 'Change the time for Evening check, now 8:00 PM' }));
    await fireEvent.press(await screen.findByRole('radio', { name: '9:30 PM' }));
    await act(async () => undefined);
    expect(screen.getByRole('switch', { name: 'Evening check, 9:30 PM · only if nothing is logged' })).toBeOnTheScreen();
  });
});

describe('ReminderSync', () => {
  it('schedules on mount, and a meal written later (a log or a sync) moves tonight to tomorrow', async () => {
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
    setReminderPref('evening', { on: true });
    jest.useFakeTimers({ now: nowMs, doNotFake: ['nextTick', 'setImmediate'] });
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
    await renderRouter({ _layout: Root, index: () => null }, { initialUrl: '/' });
    await waitFor(() => expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1));
    expect(scheduled()[0].trigger.date).toBe(local(2026, 11, 25, 20));

    await act(async () => {
      await meal(phoneDate(nowMs));
      jest.advanceTimersByTime(RESYNC_MS + 10);
    });
    await waitFor(() => expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(2));
    expect(scheduled()[1].trigger.date).toBe(local(2026, 11, 26, 20));
    expect(N.setNotificationHandler).toHaveBeenCalledTimes(1);
    // The memory change feed stays (this file's module registry is its own)
    jest.useRealTimers();
  });
});
