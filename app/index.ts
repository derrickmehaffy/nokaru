/**
 * The app's entry. The important-notices background task is defined first, at module load:
 * when Android starts the app in the background for it, no screen mounts and Expo Router loads
 * route files lazily, so it can't be defined from a screen or layout (TaskManager.defineTask).
 *
 * Guarded, and always on to the app: a build without the task's native modules (or any failure
 * here) must never stop expo-router loading (a white screen). `require`, not `import`: imports are
 * hoisted, so a try/catch around one wouldn't run in this order.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
try {
  require('./src/features/notices/task');
} catch (e) {
  console.warn('notices: the background task could not be defined; the app starts without it', e);
}
require('expo-router/entry');
