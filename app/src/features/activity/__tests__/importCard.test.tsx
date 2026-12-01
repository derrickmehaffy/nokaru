/**
 * Settings › Health Connect › Workouts from other apps: turning it on asks Health Connect for
 * Exercise (only then), imports at once, and says what came in; declined leaves it off.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';

import { DbProvider } from '@/data/DbProvider';
import { createMemoryDb } from '@/data/db.memory';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { setHcForTests, type ImportGrants } from '@/features/health/hc';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { IMPORT_AT_KEY, IMPORT_HISTORY_KEY, IMPORT_ON_KEY, importOn } from '../import';
import { ImportCard } from '../ImportCard';

const ZEPP = 'com.huami.watch.hmwatchmanager';
const draw = async () =>
  render(
    <DbProvider db={createMemoryDb()}>
      <ThemeProvider>
        <ImportCard />
      </ThemeProvider>
    </DbProvider>,
  );
const settle = () => act(async () => undefined);

let request: jest.Mock;
const hc = (after: ImportGrants) => {
  request = jest.fn(async () => after);
  setHcForTests({
    requestImportReads: request,
    grantedImportReads: async () => after,
    exerciseSessions: async () => [
      { id: 'r1', origin: ZEPP, exerciseType: 56, startTime: '2026-11-30T15:00:00.000Z', endTime: '2026-11-30T15:40:00.000Z', paused: [] },
    ],
    grantedWorkoutReads: async () => new Set(),
  });
};

beforeEach(() => useAppConfig.setState({ activities: true }));
afterEach(() => {
  setHcForTests(null);
  useAppConfig.setState({ activities: false });
  for (const k of [IMPORT_ON_KEY, IMPORT_HISTORY_KEY, IMPORT_AT_KEY]) Storage.removeItemSync(k);
});

it('hidden until the server has activities', async () => {
  useAppConfig.setState({ activities: false });
  await draw();
  expect(screen.queryByTestId('activity-import')).toBeNull();
});

it('turning it on asks for Exercise, imports at once and says what came in', async () => {
  hc({ exercise: true, history: false });
  await draw();
  expect(request).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('activity-import-on'));
  await settle();
  expect(request).toHaveBeenCalledWith(false);
  expect(importOn()).toBe(true);
  expect(screen.getByTestId('activity-import-on')).toBeChecked();
  expect(screen.getByTestId('activity-import-note')).toHaveTextContent('Brought in 1 workout.');
});

it('Exercise declined: it stays off and says where to allow it', async () => {
  hc({ exercise: false, history: false });
  await draw();
  await fireEvent.press(screen.getByTestId('activity-import-on'));
  await settle();
  expect(importOn()).toBe(false);
  expect(screen.getByTestId('activity-import-on')).not.toBeChecked();
  expect(screen.getByText('To import, allow Exercise for Nokaru in Health Connect.')).toBeOnTheScreen();
});

it('turning it off stops importing (nothing is asked)', async () => {
  Storage.setItemSync(IMPORT_ON_KEY, '1');
  hc({ exercise: true, history: false });
  await draw();
  await settle();
  await fireEvent.press(screen.getByTestId('activity-import-on'));
  expect(importOn()).toBe(false);
  expect(request).not.toHaveBeenCalled();
});
