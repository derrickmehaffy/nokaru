/**
 * Defines the important-notices background task. TaskManager needs this at module load, in the
 * global scope: when Android starts the app in the background no screen mounts, and Expo Router loads
 * route files lazily, so the app's entry (app/index.ts) loads this file before expo-router/entry.
 * The task itself is periodic and short (see alerts.ts). On a build without the native modules this
 * does nothing, and the entry carries on to the app either way.
 */
import { loadNativeTasks, NOTICES_TASK, noticesTask } from './alerts';

export function defineNoticesTask(): boolean {
  const native = loadNativeTasks();
  if (!native) return false;
  native.TaskManager.defineTask(NOTICES_TASK, noticesTask);
  return true;
}

defineNoticesTask();
