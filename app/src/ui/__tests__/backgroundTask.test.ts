/**
 * expo-background-task and expo-task-manager (for the optional "important notices" background
 * fetch, App B notices PR 3). A smoke test that the pinned modules resolve under jest-expo with
 * the API the task will use, and that the licences screen credits them. Native: a new dev client
 * / APK is needed.
 */
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import NOTICES from '../../../THIRD_PARTY_NOTICES.md';
import pkg from '../../../package.json';

describe('background task modules', () => {
  it('are pinned to exact versions (no range)', () => {
    expect(pkg.dependencies['expo-background-task']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies['expo-task-manager']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('expose the API the notices task will use', () => {
    expect(typeof TaskManager.defineTask).toBe('function');
    expect(typeof TaskManager.isTaskRegisteredAsync).toBe('function');
    expect(typeof BackgroundTask.registerTaskAsync).toBe('function');
    expect(typeof BackgroundTask.unregisterTaskAsync).toBe('function');
    expect(BackgroundTask.BackgroundTaskResult).toEqual(expect.objectContaining({ Success: expect.anything(), Failed: expect.anything() }));
  });

  it('a task can be defined at module scope (as the notices task will be)', () => {
    expect(() => TaskManager.defineTask('nokaru-smoke-task', async () => BackgroundTask.BackgroundTaskResult.Success)).not.toThrow();
  });

  it('are credited on the licences screen', () => {
    expect(NOTICES).toMatch(/expo-background-task, expo-task-manager with unimodules-app-loader[^\n]*MIT License/);
  });
});
