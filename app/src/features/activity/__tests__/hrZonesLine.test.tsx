/**
 * The summary's heart-rate bands (heart-rate-zones.md, Z1) and Settings' maximum: cardio types only;
 * the estimate's note or the user's maximum; medication mode's note instead; nothing without dense
 * samples. Health Connect is faked; samples and birth dates are synthetic.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setHcForTests, type HrSample } from '@/features/health/hc';
import { MaxHrSetting } from '@/features/health/MaxHrSetting';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { MAX_HR_KEY, ownMaxHr, resetOwnMaxHrCache } from '../hrZones';
import { hrZonesCopy, HrZonesLine } from '../HrZonesLine';
import type { ActivityType } from '../timer';

const START = '2026-12-10T17:00:00.000Z';
const END = '2026-12-10T17:30:00.000Z';
const t0 = Date.parse(START);
/** A sample every 30 s for 30 minutes: 10 min at 80, 15 at 110, 5 at 150 (max 167: 10/15/5). */
const SAMPLES: HrSample[] = Array.from({ length: 60 }, (_, i) => ({ at: t0 + i * 30_000, bpm: i < 20 ? 80 : i < 50 ? 110 : 150 }));

const wrap = (el: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>{el}</ThemeProvider>
    </SafeAreaProvider>,
  );
const line = async (type: ActivityType = 'walk') => {
  await wrap(<HrZonesLine type={type} startedAt={START} endedAt={END} localDate="2026-12-10" />);
  await act(async () => undefined);
};

beforeEach(() => {
  // 58 on the day: Tanaka 167
  useProfile.setState({ profile: { birthDate: '1968-03-20', medicationMode: false } as never });
  setHcForTests({ heartRateSamples: async () => SAMPLES });
  Storage.removeItemSync(MAX_HR_KEY);
  resetOwnMaxHrCache();
});
afterEach(() => {
  setHcForTests(null);
  useProfile.setState({ profile: null });
});

it('a walk shows its bands, said in words, with the estimate’s note', async () => {
  await line();
  expect(screen.getByText('Light 10 min · Moderate 15 min · Vigorous 5 min')).toBeOnTheScreen();
  expect(screen.getByLabelText('Heart rate: light 10 minutes, moderate 15 minutes, vigorous 5 minutes')).toBeOnTheScreen();
  expect(screen.getByTestId('activity-zones-note')).toHaveTextContent(hrZonesCopy.estimated);
});

it('the user’s own maximum is used and named', async () => {
  Storage.setItemSync(MAX_HR_KEY, '172');
  resetOwnMaxHrCache();
  await line();
  // max 172: under 86 light, 86–120 moderate, 121 and over vigorous
  expect(screen.getByText('Light 10 min · Moderate 15 min · Vigorous 5 min')).toBeOnTheScreen();
  expect(screen.getByTestId('activity-zones-note')).toHaveTextContent('From your maximum heart rate, 172 bpm.');
  // Said in words, never "bpm" (QA 2 on #929)
  expect(screen.getByLabelText('From your maximum heart rate, 172 beats per minute.')).toBeOnTheScreen();
});

it('not for yoga, swim or other; nothing without dense samples or a maximum', async () => {
  await line('yoga');
  expect(screen.queryByTestId('activity-zones')).toBeNull();
  setHcForTests({ heartRateSamples: async () => SAMPLES.filter((_, i) => i % 6 === 0) });
  await line();
  expect(screen.queryByTestId('activity-zones')).toBeNull();
  useProfile.setState({ profile: { birthDate: null } as never });
  setHcForTests({ heartRateSamples: async () => SAMPLES });
  await line();
  expect(screen.queryByTestId('activity-zones')).toBeNull();
});

it('medication mode: the note instead of the bands, never the minutes', async () => {
  useProfile.setState({ profile: { birthDate: '1968-03-20', medicationMode: true } as never });
  await line();
  expect(screen.getByTestId('activity-zones-medication')).toHaveTextContent(hrZonesCopy.medication);
  expect(screen.queryByText(/min ·/)).toBeNull();
});

it('Settings: set a maximum, refuse one out of range, and go back to the age', async () => {
  await wrap(<MaxHrSetting />);
  expect(screen.getByTestId('max-hr-row')).toHaveTextContent('From your age', { exact: false });
  await fireEvent.press(screen.getByTestId('max-hr-row'));
  await fireEvent.changeText(screen.getByTestId('max-hr-input'), '250');
  await fireEvent.press(screen.getByTestId('max-hr-save'));
  expect(screen.getByTestId('max-hr-error')).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByTestId('max-hr-input'), '172');
  await fireEvent.press(screen.getByTestId('max-hr-save'));
  expect(ownMaxHr()).toBe(172);
  expect(screen.getByTestId('max-hr-row')).toHaveTextContent('172 bpm', { exact: false });
  expect(screen.getByLabelText('Maximum heart rate, 172 beats per minute')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('max-hr-row'));
  await fireEvent.press(screen.getByTestId('max-hr-age'));
  expect(ownMaxHr()).toBeNull();
});
