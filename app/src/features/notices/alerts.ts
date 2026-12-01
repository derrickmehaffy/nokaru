/**
 * Important-notice alerts (notices PR 3): an opt-in background check that posts a local
 * notification for an `important` notice, on its own `notices` channel.
 *
 * - **Off by default.** Turning it on asks for notification permission (a user action, in the
 *   foreground); if that's denied, it stays off and says how to allow it in Android settings.
 * - **Periodic and short.** expo-background-task runs it through WorkManager about every hour
 *   (Android decides exactly when). FOREGROUND_SERVICE is blocked in app.config.ts (SEC-018), so
 *   WorkManager can't promote this to long-running or expedited work: keep it one quick fetch and
 *   at most one notification, under CHECK_DEADLINE_MS. Never make it long-running.
 * - **Only from the background.** While the app is open, Today's banner shows the notice instead,
 *   and a notice seen there is never notified afterwards.
 * - **Nothing without permission.** The background check only reads the permission; it never
 *   asks, and posts nothing when it isn't granted.
 * - Each notice is notified at most once, and never once dismissed.
 */
import type * as BackgroundTaskModule from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import type * as TaskManagerModule from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { create } from 'zustand';

import { now } from '@/data/clock';
import { noticeToAlert } from './logic';
import { installedVersionCode, markNoticesNotified, refreshNotices, useNotices } from './store';

export const NOTICES_TASK = 'nokaru.notices-check';
export const NOTICES_CHANNEL_ID = 'notices';
/** Marks our notification, so nothing else mistakes it for theirs (e.g. the gym's handler). */
export const NOTICE_NOTIFICATION_KIND = 'notice';
export const NOTICE_ALERTS_KEY = 'notices.alerts';
/** WorkManager's interval, in minutes: notices are rarely urgent, and the battery matters more. */
export const CHECK_INTERVAL_MINUTES = 60;
/**
 * The whole check gives up after this: one fetch and one notification, never long-running. Just
 * above apiFetch's own 20 s request timeout, so a slow network ends as "nothing new" and this
 * only catches anything else that hangs.
 */
export const CHECK_DEADLINE_MS = 25_000;
const BODY_MAX = 240;

/** expo-background-task's BackgroundTaskResult, without loading the module to read it. */
export const TASK_RESULT = { Success: 1, Failed: 2 } as const;

interface NativeTasks {
  BackgroundTask: typeof BackgroundTaskModule;
  TaskManager: typeof TaskManagerModule;
}
let nativeTasks: NativeTasks | null | undefined;

function requireNativeTasks(): NativeTasks {
  return {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    BackgroundTask: require('expo-background-task') as typeof BackgroundTaskModule,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    TaskManager: require('expo-task-manager') as typeof TaskManagerModule,
  };
}
let loader: () => NativeTasks = requireNativeTasks;

/** Tests: forget the loaded modules and load them with `load` next time (e.g. one that throws). */
export function resetNativeTasksForTest(load: () => NativeTasks = requireNativeTasks): void {
  nativeTasks = undefined;
  loader = load;
}

/**
 * The two native modules, loaded lazily and guarded: a build without them (a dev client from before
 * #121) must still start. Null when either is missing; this screen then says the feature isn't
 * available on this build, and nothing else changes.
 */
export function loadNativeTasks(): NativeTasks | null {
  if (nativeTasks !== undefined) return nativeTasks;
  try {
    nativeTasks = loader();
  } catch (e) {
    console.warn('notices: background tasks are not available on this build', e);
    nativeTasks = null;
  }
  return nativeTasks;
}

/** Whether this build can run the background check at all. */
export function noticeAlertsAvailable(): boolean {
  return loadNativeTasks() != null;
}

function readOn(): boolean {
  try {
    return Storage.getItemSync(NOTICE_ALERTS_KEY) === '1';
  } catch {
    return false;
  }
}

/** The opt-in, for the switch. */
export const useNoticeAlerts = create<{ on: boolean }>()(() => ({ on: readOn() }));

function writeOn(on: boolean): void {
  try {
    if (on) Storage.setItemSync(NOTICE_ALERTS_KEY, '1');
    else Storage.removeItemSync(NOTICE_ALERTS_KEY);
  } catch {
    // storage failure: the switch still reflects this session
  }
  useNoticeAlerts.setState({ on });
}

async function permissionGranted(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(NOTICES_CHANNEL_ID, {
    name: 'Notices',
    description: 'Important notices about Nokaru, such as planned maintenance.',
    // eslint-disable-next-line import/namespace -- re-exported enum the rule can't see
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** Registers or unregisters the WorkManager task to match the opt-in. Fails soft. */
export async function syncNoticeAlerts(): Promise<void> {
  const native = loadNativeTasks();
  if (!native) return;
  const { BackgroundTask, TaskManager } = native;
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(NOTICES_TASK);
    const on = useNoticeAlerts.getState().on;
    if (on && !registered) await BackgroundTask.registerTaskAsync(NOTICES_TASK, { minimumInterval: CHECK_INTERVAL_MINUTES });
    if (!on && registered) await BackgroundTask.unregisterTaskAsync(NOTICES_TASK);
  } catch {
    // no module (tests, Expo Go): nothing to register
  }
}

/**
 * The switch. On asks for notification permission (in the foreground, from the user's tap) and
 * stays off when it's denied. Returns the result for the screen to explain.
 */
export async function setNoticeAlerts(on: boolean): Promise<'on' | 'off' | 'denied' | 'unavailable'> {
  if (on && !noticeAlertsAvailable()) return 'unavailable';
  if (!on) {
    writeOn(false);
    await syncNoticeAlerts();
    return 'off';
  }
  let granted = await permissionGranted();
  if (!granted) {
    try {
      const current = await Notifications.getPermissionsAsync();
      if (current.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted;
    } catch {
      granted = false;
    }
  }
  if (!granted) {
    writeOn(false);
    await syncNoticeAlerts();
    return 'denied';
  }
  try {
    await ensureChannel();
  } catch {
    // the channel is made again before posting
  }
  writeOn(true);
  await syncNoticeAlerts();
  return 'on';
}

export type CheckResult = 'off' | 'foreground' | 'no-permission' | 'nothing' | 'posted';

/**
 * One background check: refresh the notices (throttled), then post at most one notification
 * for an important notice not dismissed, notified or seen. Never asks for permission.
 */
export async function runNoticesCheck(): Promise<CheckResult> {
  if (!readOn()) return 'off';
  await refreshNotices();
  // Only from the background: with the app open, Today's banner shows it instead
  if (AppState.currentState === 'active') return 'foreground';
  const s = useNotices.getState();
  const notice = noticeToAlert(s.notices, now(), installedVersionCode(), s.dismissed, s.notified);
  if (!notice) return 'nothing';
  if (!(await permissionGranted())) return 'no-permission';
  await ensureChannel();
  const body = notice.body.length > BODY_MAX ? `${notice.body.slice(0, BODY_MAX - 1).trimEnd()}…` : notice.body;
  await Notifications.scheduleNotificationAsync({
    content: { title: notice.title, body, data: { kind: NOTICE_NOTIFICATION_KIND, id: notice.id } },
    trigger: Platform.OS === 'android' ? { channelId: NOTICES_CHANNEL_ID } : null,
  });
  markNoticesNotified([notice.id]);
  return 'posted';
}

/** The task body: the check under a hard deadline, so a slow network can't keep it running. */
export async function noticesTask(): Promise<BackgroundTaskModule.BackgroundTaskResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('notices check: deadline')), CHECK_DEADLINE_MS);
    });
    await Promise.race([runNoticesCheck(), deadline]);
    return TASK_RESULT.Success as BackgroundTaskModule.BackgroundTaskResult;
  } catch {
    return TASK_RESULT.Failed as BackgroundTaskModule.BackgroundTaskResult;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
