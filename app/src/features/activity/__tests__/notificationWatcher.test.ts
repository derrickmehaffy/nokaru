/**
 * The workout notification is app-wide (QA on #343): going to the background from any screen
 * shows it while a workout is running or paused, and coming back clears it.
 */
import { AppState } from 'react-native';

import { setClock } from '@/data/clock';
import { installWorkoutNotification, onAppStateForWorkout } from '../notificationWatcher';
import { clearActivityDraft, finish, pause, saveActivityDraft, start } from '../timer';

const mockShow = jest.fn();
const mockClear = jest.fn();
jest.mock('../notification', () => ({
  showWorkoutNotification: (...a: unknown[]) => mockShow(...a),
  clearWorkoutNotification: () => mockClear(),
}));

const T0 = Date.parse('2026-12-02T15:00:00.000Z');
const CID = '7f0b6c1e-3a2d-4c5e-8f9a-0b1c2d3e4f50';

beforeEach(() => {
  mockShow.mockClear();
  mockClear.mockClear();
  setClock(() => T0 + 60_000);
  clearActivityDraft();
});
afterEach(() => {
  setClock(null);
  clearActivityDraft();
});

it('background with a running workout shows it, from the saved draft', () => {
  const d = start('run', CID, T0);
  saveActivityDraft(d);
  onAppStateForWorkout('background');
  expect(mockShow).toHaveBeenCalledWith(d, T0 + 60_000);
});

it('a paused workout shows too; back in the app clears it', () => {
  saveActivityDraft(pause(start('walk', CID, T0), T0 + 30_000));
  onAppStateForWorkout('background');
  expect(mockShow).toHaveBeenCalledTimes(1);
  onAppStateForWorkout('active');
  expect(mockClear).toHaveBeenCalledTimes(1);
});

it('no workout, or one already finished, never shows', () => {
  onAppStateForWorkout('background');
  saveActivityDraft(finish(start('ride', CID, T0), T0 + 30_000));
  onAppStateForWorkout('background');
  expect(mockShow).not.toHaveBeenCalled();
  expect(mockClear).toHaveBeenCalledTimes(2);
});

it('install clears a leftover notification and listens to AppState until stopped', () => {
  const remove = jest.fn();
  const add = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove } as never);
  const stop = installWorkoutNotification();
  expect(mockClear).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith('change', onAppStateForWorkout);
  stop();
  expect(remove).toHaveBeenCalled();
  add.mockRestore();
});
