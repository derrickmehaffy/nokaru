/**
 * The Today/Move entry row re-reads the workout draft on each refresh (focus). Today stays mounted
 * under the workout screen, and a bare read in render was cached (React Compiler), so it kept
 * "Start a workout" during a workout (found on the device for #343).
 */
import { act, render, screen } from '@testing-library/react-native';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { StartWorkoutRow } from '../StartWorkoutRow';
import { clearActivityDraft, saveActivityDraft, start } from '../timer';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const CID = '7f0b6c1e-3a2d-4c5e-8f9a-0b1c2d3e4f50';
const row = (refreshKey: unknown) => (
  <ThemeProvider>
    <StartWorkoutRow refreshKey={refreshKey} />
  </ThemeProvider>
);

beforeEach(() => {
  clearActivityDraft();
  useAppConfig.setState({ activities: true });
});
afterEach(() => {
  clearActivityDraft();
  useAppConfig.setState({ activities: false });
});

it('hidden while the server does not announce activities', async () => {
  useAppConfig.setState({ activities: false });
  await render(row(true));
  expect(screen.queryByTestId('start-workout')).toBeNull();
});

it('a workout started while the row stayed mounted shows once the screen is focused again', async () => {
  const view = await render(row(true));
  expect(screen.getByText('Start a workout')).toBeOnTheScreen();
  // Today loses focus to the workout screen; a walk starts there
  await view.rerender(row(false));
  saveActivityDraft(start('walk', CID, Date.parse('2026-12-02T15:00:00.000Z')));
  // Back on Today
  await view.rerender(row(true));
  expect(screen.getByText('Workout in progress · Walk')).toBeOnTheScreen();
  // Saved or discarded there: back to the plain row
  await view.rerender(row(false));
  clearActivityDraft();
  await act(async () => view.rerender(row(true)));
  expect(screen.getByText('Start a workout')).toBeOnTheScreen();
});
