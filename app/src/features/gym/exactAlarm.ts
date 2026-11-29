/**
 * Android "Alarms & reminders" (SCHEDULE_EXACT_ALARM) for on-time rest alerts.
 *
 * Without it, expo-notifications schedules with the inexact setAndAllowWhileIdle,
 * which the system can defer by minutes. With it, the rest notification uses
 * `delivery: 'alarmClock'` (setAlarmClock, never deferred). The state is re-read at
 * every schedule: the user can revoke it in system settings at any time.
 *
 * We ask once, as a calm in-app sheet the first time rest starts, and remember the
 * answer in kv; Settings › Rest alerts on time re-offers it. Every call fails soft.
 */
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import { Platform } from 'react-native';

/** 'declined' after "Not now", 'asked' after "Allow": either way the sheet never shows again. */
export const EXACT_ASK_KEY = 'gym.exactAlarmAsk';
export type ExactAskAnswer = 'declined' | 'asked';

export function exactAlarmSupported(): boolean {
  return Platform.OS === 'android';
}

export async function exactAlarmGranted(): Promise<boolean> {
  if (!exactAlarmSupported()) return false;
  try {
    return (await Notifications.getExactAlarmPermissionsAsync()).granted === true;
  } catch {
    return false;
  }
}

/** True only the first time, on Android, while the permission isn't granted. */
export async function shouldAskExactAlarm(): Promise<boolean> {
  if (!exactAlarmSupported()) return false;
  try {
    if (Storage.getItemSync(EXACT_ASK_KEY)) return false;
  } catch {
    return false;
  }
  return !(await exactAlarmGranted());
}

export function rememberExactAsk(answer: ExactAskAnswer): void {
  try {
    Storage.setItemSync(EXACT_ASK_KEY, answer);
  } catch {
    // ignore: worst case the sheet shows once more
  }
}

/**
 * Opens the system "Alarms & reminders" screen and resolves with the new state when
 * the user is back. Resolves false on any failure (never declared, no activity).
 */
export async function requestExactAlarm(): Promise<boolean> {
  if (!exactAlarmSupported()) return false;
  try {
    return (await Notifications.requestExactAlarmPermissionsAsync()).granted === true;
  } catch {
    return false;
  }
}
