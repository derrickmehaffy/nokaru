/**
 * On-time rest alerts: `delivery: 'alarmClock'` only while Alarms & reminders is
 * granted, re-checked at every schedule; otherwise today's trigger, silently.
 */
import { Platform } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

import {
  EXACT_ASK_KEY,
  exactAlarmGranted,
  rememberExactAsk,
  requestExactAlarm,
  shouldAskExactAlarm,
} from '../exactAlarm';
import { onRestNotificationReceived, REST_KIND, setRestNotification } from '../notify';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'n-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  addNotificationReceivedListener: jest.fn(),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<Record<string, jest.Mock>>('expo-notifications');

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  Storage.removeItemSync(EXACT_ASK_KEY);
  Storage.removeItemSync('gym.restNotifId');
  notif.getExactAlarmPermissionsAsync.mockReset().mockResolvedValue({ granted: false });
  notif.requestExactAlarmPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  notif.scheduleNotificationAsync.mockClear();
});

afterEach(() => jest.restoreAllMocks());

const lastTrigger = () => notif.scheduleNotificationAsync.mock.calls.at(-1)![0].trigger;

describe('rest notification delivery', () => {
  it('uses alarmClock when Alarms & reminders is granted', async () => {
    notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: true });
    await setRestNotification(Date.now() + 90_000, 'Rest done', 'Next: Leg press');
    expect(lastTrigger()).toEqual(expect.objectContaining({ delivery: 'alarmClock', channelId: 'gym-timer' }));
  });

  it("falls back silently to today's trigger when it isn't", async () => {
    await setRestNotification(Date.now() + 90_000, 'Rest done', 'Next: Leg press');
    expect(lastTrigger()).not.toHaveProperty('delivery');
    expect(lastTrigger().type).toBe('date');
  });

  it('re-checks at every schedule (revoked between two rests)', async () => {
    notif.getExactAlarmPermissionsAsync.mockResolvedValueOnce({ granted: true }).mockResolvedValueOnce({ granted: false });
    await setRestNotification(Date.now() + 90_000);
    expect(lastTrigger().delivery).toBe('alarmClock');
    await setRestNotification(Date.now() + 90_000);
    expect(lastTrigger()).not.toHaveProperty('delivery');
    expect(notif.getExactAlarmPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  it('a failing permission check still schedules (best effort)', async () => {
    notif.getExactAlarmPermissionsAsync.mockRejectedValue(new Error('no module'));
    await setRestNotification(Date.now() + 90_000);
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(lastTrigger()).not.toHaveProperty('delivery');
  });

  it('never asks for alarmClock off Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: true });
    await setRestNotification(Date.now() + 90_000);
    expect(lastTrigger()).not.toHaveProperty('delivery');
  });
});

describe('the Gym timers channel', () => {
  it('sets no lockscreenVisibility: Android ignores it on an app-created channel', async () => {
    await setRestNotification(Date.now() + 90_000, 'Rest done', 'Next: Leg press');
    expect(notif.setNotificationChannelAsync).toHaveBeenCalledWith('gym-timer', expect.objectContaining({ name: 'Gym timers' }));
    const options = notif.setNotificationChannelAsync.mock.calls[0][1] as Record<string, unknown>;
    expect(options).not.toHaveProperty('lockscreenVisibility');
  });
});

describe('the one-time ask', () => {
  it('asks only while not granted and not answered', async () => {
    expect(await shouldAskExactAlarm()).toBe(true);
    notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: true });
    expect(await shouldAskExactAlarm()).toBe(false);
  });

  it('"Not now" is remembered and never asked again', async () => {
    rememberExactAsk('declined');
    expect(Storage.getItemSync(EXACT_ASK_KEY)).toBe('declined');
    expect(await shouldAskExactAlarm()).toBe(false);
  });

  it('"Allow" also counts as asked', async () => {
    rememberExactAsk('asked');
    expect(await shouldAskExactAlarm()).toBe(false);
  });

  it('request returns the new state and fails soft', async () => {
    expect(await requestExactAlarm()).toBe(true);
    notif.requestExactAlarmPermissionsAsync.mockRejectedValue(new Error('not declared'));
    expect(await requestExactAlarm()).toBe(false);
    expect(await exactAlarmGranted()).toBe(false);
  });

  it('off Android: never asks, never requests', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    expect(await shouldAskExactAlarm()).toBe(false);
    expect(await requestExactAlarm()).toBe(false);
    expect(notif.requestExactAlarmPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('onRestNotificationReceived', () => {
  it('fires only for our rest notification and unsubscribes', () => {
    const remove = jest.fn();
    let handler: ((n: unknown) => void) | undefined;
    notif.addNotificationReceivedListener.mockImplementation((h: (n: unknown) => void) => {
      handler = h;
      return { remove };
    });
    const fn = jest.fn();
    const off = onRestNotificationReceived(fn);
    handler?.({ request: { content: { data: { kind: 'other' } } } });
    expect(fn).not.toHaveBeenCalled();
    handler?.({ request: { content: { data: { kind: REST_KIND } } } });
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    expect(remove).toHaveBeenCalled();
  });

  it('a missing listener API is a no-op', () => {
    notif.addNotificationReceivedListener.mockImplementation(() => {
      throw new Error('no module');
    });
    expect(() => onRestNotificationReceived(jest.fn())()).not.toThrow();
  });
});
