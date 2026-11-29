/**
 * Rest-end local notification (expo-notifications). Scheduled when a rest
 * starts, cancelled on finish/skip and whenever the app is in the foreground
 * (the in-app countdown and vibration cover that case). Every call fails
 * soft: no permission or no module means no notification, never a crash.
 */
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import { Platform } from 'react-native';

const CHANNEL_ID = 'gym-timer';
const ASKED_KEY = 'gym.notifAsked';

let channelReady = false;
let handlerSet = false;

/** Don't show a banner while the app is open; the screen already shows the timer. */
export function installForegroundHandler(): void {
  if (handlerSet) return;
  handlerSet = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
  } catch {
    // ignore
  }
}

/** Ask once, at first use. Returns whether we may post notifications. */
export async function ensurePermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (Storage.getItemSync(ASKED_KEY) || !current.canAskAgain) return false;
    Storage.setItemSync(ASKED_KEY, '1');
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

async function ensureChannel(): Promise<void> {
  if (channelReady || Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Gym timers',
    // eslint-disable-next-line import/namespace -- re-exported enum the rule can't see
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 400, 200, 400],
  });
  channelReady = true;
}

/** Schedule the "rest done" notification at endAt. Returns its id, or null. */
export async function scheduleRestEnd(endAt: number, title: string, body: string): Promise<string | null> {
  try {
    if (!(await ensurePermission())) return null;
    await ensureChannel();
    return await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(endAt),
        channelId: CHANNEL_ID,
      },
    });
  } catch {
    return null;
  }
}

export async function cancelScheduled(id: string | null | undefined): Promise<void> {
  if (!id) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    // ignore
  }
}
