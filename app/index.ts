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
// The gym's "Log as planned" (the "Rest done" notification's action): Android runs it headless when
// the action is pressed with the app in the background or killed.
try {
  require('./src/features/gym/restActionTask');
} catch (e) {
  console.warn('gym: the "Log as planned" task could not be defined; the app starts without it', e);
}
// The quick-log widget's draw task, for the same reason: Android starts the app headless to draw it.
try {
  require('./src/features/widget/task').registerQuickLogTask();
} catch (e) {
  console.warn('widget: the quick-log draw task could not be registered; the app starts without it', e);
}
require('expo-router/entry');
