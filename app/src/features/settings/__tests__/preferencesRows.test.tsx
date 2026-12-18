/**
 * Settings rows for synced preferences (preferences.md §3, §4). Without app-config `preferences` the
 * old rows stay (Workout layout's two choices and One exercise at a time; no Show both). With it, one
 * gym-day layout row of three replaces those two, and Show both sits under Units. Every pick goes
 * through changePref, so it counts as the user's own choice.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Storage from 'expo-sqlite/kv-store';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { ONE_PAGE_KEY, onePageOn, resetOnePageCache } from '@/features/gym/onePage';
import { WorkoutLayoutRow } from '@/features/gym/WorkoutLayoutRow';
import { resetWorkoutLayoutCache, setWorkoutLayout, WORKOUT_LAYOUT_KEY, workoutLayout } from '@/features/gym/workoutLayout';
import { PREFS_SYNC_KEY, resetShowBothCache, SHOW_BOTH_KEY, showBothUnits } from '@/features/preferences/prefs';
import { setProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { OnePageRow } from '../OnePageRow';
import { UnitsSetting } from '../UnitsSetting';

const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);
const checked = (id: string) => screen.getByTestId(id).props.accessibilityState?.checked as boolean;
const touched = () => (JSON.parse(Storage.getItemSync(PREFS_SYNC_KEY) ?? '{}') as { touched?: Record<string, unknown> }).touched ?? {};

beforeEach(() => {
  for (const k of [WORKOUT_LAYOUT_KEY, SHOW_BOTH_KEY, PREFS_SYNC_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(ONE_PAGE_KEY, '1');
  resetOnePageCache();
  resetWorkoutLayoutCache();
  resetShowBothCache();
});
afterEach(() => useAppConfig.setState({ preferences: false }));

describe('without the flag', () => {
  it('keeps the two layout choices and the One exercise at a time switch; no Show both', async () => {
    setWorkoutLayout('list');
    setProfile({ ...PROFILE });
    await render(wrap(<><WorkoutLayoutRow /><OnePageRow /><UnitsSetting /></>));
    expect(screen.getByTestId('workout-layout-list')).toBeOnTheScreen();
    expect(screen.getByTestId('workout-layout-swipe')).toBeOnTheScreen();
    expect(screen.queryByTestId('workout-layout-one-at-a-time')).toBeNull();
    expect(screen.getByTestId('one-page-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-show-both')).toBeNull();
  });

  it("a pick counts as the user's layout: List keeps One exercise at a time as it is", async () => {
    setWorkoutLayout('swipe');
    await render(wrap(<><WorkoutLayoutRow /><OnePageRow /></>));
    await fireEvent.press(screen.getByTestId('workout-layout-list'));
    expect(workoutLayout()).toBe('list');
    expect(onePageOn()).toBe(true);
    expect(touched().gymDayLayout).toEqual(expect.any(String));
    await fireEvent.press(screen.getByTestId('one-page-row'));
    expect(onePageOn()).toBe(false);
    expect(workoutLayout()).toBe('list');
  });
});

describe('with synced preferences', () => {
  beforeEach(() => useAppConfig.setState({ preferences: true }));

  it('one row of three replaces Workout layout and One exercise at a time', async () => {
    setWorkoutLayout('list');
    await render(wrap(<><WorkoutLayoutRow /><OnePageRow /></>));
    expect(screen.queryByTestId('one-page-row')).toBeNull();
    expect(screen.getByTestId('workout-layout-row')).toHaveTextContent(/On the folded screen\. Saved to your account/);
    expect(checked('workout-layout-one-at-a-time')).toBe(true);
    await fireEvent.press(screen.getByTestId('workout-layout-list'));
    expect(checked('workout-layout-list')).toBe(true);
    expect(workoutLayout()).toBe('list');
    expect(onePageOn()).toBe(false);
    await fireEvent.press(screen.getByTestId('workout-layout-swipe'));
    expect(checked('workout-layout-swipe')).toBe(true);
    expect(workoutLayout()).toBe('swipe');
    await fireEvent.press(screen.getByTestId('workout-layout-one-at-a-time'));
    expect(workoutLayout()).toBe('list');
    expect(onePageOn()).toBe(true);
  });

  it('Show both sits under Units and switches', async () => {
    setProfile({ ...PROFILE });
    await render(wrap(<UnitsSetting />));
    expect(screen.getByTestId('settings-show-both').props.accessibilityLabel).toBe('Show both, Adds the other system in brackets, like 10.0 lb (4.5 kg)');
    expect(checked('settings-show-both')).toBe(false);
    await fireEvent.press(screen.getByTestId('settings-show-both'));
    expect(checked('settings-show-both')).toBe(true);
    expect(showBothUnits()).toBe(true);
    expect(touched().showBothUnits).toEqual(expect.any(String));
  });
});

const PROFILE = { documentId: 'prof1', updatedAt: '2026-12-01T12:00:00.000Z', heightCm: 180, birthDate: '1990-01-01', formulaBasis: 'average', activityLevel: 'sedentary', startWeightKg: 80, goalWeightKg: 75, startDate: '2026-12-01', calorieTarget: null, proteinTargetG: null, stepsTarget: null, units: 'metric', timezone: 'UTC', theme: 'dark' };
