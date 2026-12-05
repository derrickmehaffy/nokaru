/**
 * "Log as planned"'s background task (restAction.ts). expo-notifications runs it for a notification
 * action pressed while the app is in the background or killed (Android; with
 * `opensAppToForeground: false` no screen opens). TaskManager needs it defined at module load, in the
 * global scope, like the notices task: the app's entry (app/index.ts) loads this file before
 * expo-router/entry. The foreground response listener is installed here too.
 *
 * The task only acts on `gym-rest-done` / `log-planned` (the handler ignores anything else: a
 * received push, another category, a plain tap). On a build without the native modules this does
 * nothing, and the entry carries on either way.
 */
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { handleRestActionResponse, installRestActionListener } from './restActionHandler';

export const LOG_PLANNED_TASK = 'nokaru-gym-log-planned';

/** The task body: the response is the task's `data`. Never throws. */
export async function logPlannedTask({ data, error }: { data?: unknown; error?: unknown }): Promise<void> {
  if (error) return;
  try {
    await handleRestActionResponse(data);
  } catch {
    console.warn('gym: "Log as planned" task failed');
  }
}

export function defineLogPlannedTask(): boolean {
  try {
    TaskManager.defineTask(LOG_PLANNED_TASK, logPlannedTask as TaskManager.TaskManagerTaskExecutor);
    void Notifications.registerTaskAsync(LOG_PLANNED_TASK).catch(() => undefined);
  } catch {
    return false;
  }
  installRestActionListener();
  return true;
}

defineLogPlannedTask();
