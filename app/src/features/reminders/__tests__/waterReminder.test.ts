/**
 * The water reminder (owner request; off by default): every 2 h within his waking window
 * (editable), skipped when he logged water in the hour before; local scheduling only; the
 * notification says "Time for some water?" with no amounts or health values.
 */
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';

import { createDb, type Db } from '@/data/db';
import { logWater } from '@/features/water/data';
import { clearReminders, REMINDER_CHANNEL, REMINDER_KIND, syncReminders } from '../notify';
import { DEFAULT_PREFS, parsePrefs, REMINDERS_KEY, reloadReminderPrefs, setWaterReminderPref, useReminderPrefs } from '../prefs';
import { nextWaterAt } from '../schedule';

jest.mock('expo-notifications', () => {
  let n = 0;
  return {
    getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    setNotificationChannelAsync: jest.fn(async () => null),
    scheduleNotificationAsync: jest.fn(async () => `notif-${++n}`),
    cancelScheduledNotificationAsync: jest.fn(async () => undefined),
    AndroidImportance: { HIGH: 4, DEFAULT: 3 },
    SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
  };
});
const N = Notifications as jest.Mocked<typeof Notifications>;
const local = (d: number, h: number, mi = 0) => new Date(2026, 11, d, h, mi).getTime();
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe('nextWaterAt: every 2 h from `from` to `to`, skipped right after a drink', () => {
  it('the next slot after now', () => {
    expect(nextWaterAt(local(1, 10, 30), '09:00', '21:00', null)).toBe(local(1, 11));
    expect(nextWaterAt(local(1, 7, 0), '09:00', '21:00', null)).toBe(local(1, 9));
    // 21:00 is the last slot; after it, tomorrow's first
    expect(nextWaterAt(local(1, 20, 59), '09:00', '21:00', null)).toBe(local(1, 21));
    expect(nextWaterAt(local(1, 21, 1), '09:00', '21:00', null)).toBe(local(2, 9));
  });

  it('a drink in the hour before a slot skips it; an earlier one does not', () => {
    expect(nextWaterAt(local(1, 10, 30), '09:00', '21:00', local(1, 10, 15))).toBe(local(1, 13));
    expect(nextWaterAt(local(1, 10, 30), '09:00', '21:00', local(1, 9, 59))).toBe(local(1, 11));
  });

  it('his own window', () => {
    expect(nextWaterAt(local(1, 6, 0), '07:30', '12:00', null)).toBe(local(1, 7, 30));
    expect(nextWaterAt(local(1, 11, 31), '07:30', '12:00', null)).toBe(local(2, 7, 30));
  });
});

describe('prefs', () => {
  beforeEach(() => {
    Storage.removeItemSync(REMINDERS_KEY);
    reloadReminderPrefs();
  });

  it('off by default, 9 AM to 9 PM; a bad or backwards window falls back to the default', () => {
    expect(DEFAULT_PREFS.water).toEqual({ on: false, from: '09:00', to: '21:00' });
    expect(parsePrefs(JSON.stringify({ water: { on: true, from: '10:00', to: '08:00' } })).water).toEqual({ on: true, from: '09:00', to: '21:00' });
    expect(parsePrefs(JSON.stringify({ water: { on: 'yes', from: '7am' } })).water).toEqual(DEFAULT_PREFS.water);
  });

  it('kept on the phone; a window that ends before it starts is refused', () => {
    setWaterReminderPref({ on: true, from: '08:00' });
    expect(JSON.parse(Storage.getItemSync(REMINDERS_KEY)!).water).toEqual({ on: true, from: '08:00', to: '21:00' });
    setWaterReminderPref({ to: '07:00' });
    expect(useReminderPrefs.getState().prefs.water.to).toBe('21:00');
  });
});

describe('scheduling', () => {
  let db: Db;
  let nowMs: number;
  const waterCalls = () =>
    N.scheduleNotificationAsync.mock.calls
      .map((c) => c[0] as unknown as { content: { title: string; body?: string; data: Record<string, unknown> }; trigger: { date: number; channelId: string } })
      .filter((c) => c.content.data.reminder === 'water');

  beforeEach(() => {
    jest.clearAllMocks();
    Storage.removeItemSync(REMINDERS_KEY);
    Storage.removeItemSync('reminders.pending');
    reloadReminderPrefs();
    db = createDb('memory');
    nowMs = local(1, 10, 30);
  });

  it('nothing while off (the default)', async () => {
    await syncReminders(db, () => nowMs);
    expect(waterCalls()).toEqual([]);
  });

  it('on: the next slot, words only (no amounts or values), on the reminders channel, opening Today', async () => {
    setWaterReminderPref({ on: true });
    await syncReminders(db, () => nowMs);
    const [call] = waterCalls();
    expect(call.trigger).toMatchObject({ date: local(1, 11), channelId: REMINDER_CHANNEL });
    expect(call.content.title).toBe('Time for some water?');
    expect(call.content.body).toBeUndefined();
    expect(JSON.stringify(call.content)).not.toMatch(/\d+\s*(oz|ml)|goal/i);
    expect(call.content.data).toEqual({ kind: REMINDER_KIND, reminder: 'water', url: '/' });
  });

  it('a drink moves it past the next slot; turning it off or signing out cancels it', async () => {
    setWaterReminderPref({ on: true });
    await syncReminders(db, () => nowMs);
    await logWater(db, { ml: 236.6, tz: TZ, at: local(1, 10, 20) });
    await syncReminders(db, () => nowMs);
    expect(waterCalls().map((c) => c.trigger.date)).toEqual([local(1, 11), local(1, 13)]);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    setWaterReminderPref({ on: false });
    await syncReminders(db, () => nowMs);
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(2);
    setWaterReminderPref({ on: true });
    await syncReminders(db, () => nowMs);
    clearReminders();
    await new Promise((r) => setTimeout(r, 0));
    expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(3);
    expect(useReminderPrefs.getState().prefs.water.on).toBe(false);
  });

  it('no permission: nothing scheduled', async () => {
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true } as never);
    setWaterReminderPref({ on: true });
    await syncReminders(db, () => nowMs);
    expect(waterCalls()).toEqual([]);
  });
});
