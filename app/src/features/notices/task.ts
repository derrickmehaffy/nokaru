/**
 * Defines the important-notices background task. TaskManager needs this at module load, in the
 * global scope: when Android starts the app in the background no screen mounts, and Expo Router
 * loads route files lazily, so the app's entry (app/index.ts) imports this file before
 * expo-router/entry. The task itself is periodic and short (see alerts.ts).
 */
import * as TaskManager from 'expo-task-manager';

import { NOTICES_TASK, noticesTask } from './alerts';

TaskManager.defineTask(NOTICES_TASK, noticesTask);
