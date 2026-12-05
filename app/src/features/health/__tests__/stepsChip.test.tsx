/**
 * L4 (PR 13): Today's steps chip and the baseline caption (mockups Main / Today-inner, spec §10).
 * Steps are the phone's own days (PM ruling): today is the device-local date, and a profile zone
 * that differs from the phone's shows a calm note. Fictional sample user only.
 */
import { Stack } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { localToday } from '@/features/gym/readiness';
import { TodayScreen } from '@/features/today/TodayScreen';
import { deviceTimeZone } from '@/setup/profile';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';
import * as data from '../data';
import { setHcForTests } from '../hc';
import { HC_STATE_KEY, resetHealthStateForTests, setHealthState } from '../healthState';
import { stepsChipState } from '../stepsToday';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const NOW = Date.parse('2026-11-28T18:00:00.000Z');
let today: string;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-20T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: '2026-11-24',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: TodayScreen, 'settings/health': () => <Text>Health Connect screen</Text> };

async function renderToday() {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('today');
}

function connect(granted = true) {
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  setHealthState({ connectedAt: '2026-11-24T09:00:00.000Z', lastSyncAt: '2026-11-28T17:00:00.000Z', priorityHintSeen: true, userId: 'sam1' });
  setHcForTests({ hcStatus: async () => 'available', hasStepsPermission: async () => granted, stepsByLocalDay: async () => [] });
}

beforeEach(() => {
  setClock(() => NOW);
  today = localToday(NOW);
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  Storage.removeItemSync(HC_STATE_KEY);
  resetHealthStateForTests();
  // Day 5 of tracking on the phone's own date, in the phone's own zone
  useProfile.setState({ profile: { ...SAM, startDate: addDays(today, -4), timezone: deviceTimeZone() } });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  mockDims.value = { width: 360, height: 840, scale: 2, fontScale: 1 };
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

describe('stepsChipState', () => {
  const base = { today: '2026-11-28', startDate: '2026-11-24', stepsTarget: null, todaySteps: 4812, connected: true };
  it('maps each state', () => {
    expect(stepsChipState({ ...base, connected: false })).toEqual({ kind: 'notConnected' });
    expect(stepsChipState(base)).toEqual({ kind: 'baseline', steps: 4812, day: 5 });
    expect(stepsChipState({ ...base, stepsTarget: 6900 })).toEqual({ kind: 'target', steps: 4812, target: 6900 });
    expect(stepsChipState({ ...base, startDate: '2026-11-15' })).toEqual({ kind: 'baseline', steps: 4812, day: 14 });
  });

  it("the baseline caption is gone once the check-in owns the baseline (from week 3's tracking days)", () => {
    // Day 15 onward is completeWeeks ≥ 2: the week-2 check-in sets the baseline (A18)
    expect(stepsChipState({ ...base, startDate: '2026-11-14' })).toEqual({ kind: 'noTarget', steps: 4812 });
    // completeWeeks 3 (day 22+)
    expect(stepsChipState({ ...base, startDate: '2026-11-07', todaySteps: null })).toEqual({ kind: 'noTarget', steps: null });
  });
});

describe("Today's steps chip", () => {
  it('not connected: the chip shows — and opens Connect', async () => {
    await renderToday();
    const chip = screen.getByRole('button', { name: 'Steps: not connected' });
    expect(chip).toBeOnTheScreen();
    expect(screen.queryByText(/Building your baseline/)).toBeNull();
    await fireEvent.press(chip);
    expect(await screen.findByText('Health Connect screen')).toBeOnTheScreen();
  });

  it("another account's connection on this phone: Today shows not connected (QA privacy)", async () => {
    connect();
    Storage.setItemSync(USER_ID_KEY, 'otherAccount');
    data.saveDaySteps(db, { localDate: today, steps: 4812, source: 'health_connect' });
    await renderToday();
    expect(await screen.findByRole('button', { name: 'Steps: not connected' })).toBeOnTheScreen();
    expect(screen.queryByText('4,812')).toBeNull();
  });

  it('revoked: — again, and the stored day stays', async () => {
    connect(false);
    data.saveDaySteps(db, { localDate: today, steps: 4812, source: 'health_connect' });
    await renderToday();
    expect(await screen.findByRole('button', { name: 'Steps: not connected' })).toBeOnTheScreen();
    expect(data.stepsForDay(db, today)?.steps).toBe(4812);
  });

  it('tracking days 1–14 with no target: "Building your baseline · day 5 of 14"', async () => {
    connect();
    data.saveDaySteps(db, { localDate: today, steps: 4812, source: 'health_connect' });
    await renderToday();
    expect(await screen.findByText('Building your baseline · day 5 of 14')).toBeOnTheScreen();
    expect(screen.getByLabelText('Steps: 4,812 steps')).toBeOnTheScreen();
  });

  it('with a target: "6,120" and "of 6,900"', async () => {
    connect();
    useProfile.setState({ profile: { ...useProfile.getState().profile!, stepsTarget: 6900 } });
    data.saveDaySteps(db, { localDate: today, steps: 6120, source: 'health_connect' });
    await renderToday();
    expect(await screen.findByText('6,120')).toBeOnTheScreen();
    expect(screen.getByText('of 6,900')).toBeOnTheScreen();
    expect(screen.getByLabelText('Steps: 6,120 of 6,900')).toBeOnTheScreen();
    expect(screen.queryByText(/Building your baseline/)).toBeNull();
  });

  it('a new day read while Today is open shows at once', async () => {
    connect();
    await renderToday();
    expect(await screen.findByLabelText('Steps: no steps yet')).toBeOnTheScreen();
    await act(async () => {
      data.saveDaySteps(db, { localDate: today, steps: 2100, source: 'health_connect' });
    });
    expect(await screen.findByText('2,100')).toBeOnTheScreen();
  });

  it('steps use tabular numerals and the steps colour, with the state given in text too', async () => {
    connect();
    useProfile.setState({ profile: { ...useProfile.getState().profile!, stepsTarget: 6900 } });
    data.saveDaySteps(db, { localDate: today, steps: 6120, source: 'health_connect' });
    await renderToday();
    const value = await screen.findByText('6,120');
    expect(StyleSheet.flatten(value.props.style).fontVariant).toContain('tabular-nums');
    const icon = screen.getByTestId('chip-icon-Steps', { includeHiddenElements: true });
    expect(StyleSheet.flatten(icon.props.style).color).toBe(tokens.dark.steps);
    // The state is words, not only colour
    expect(screen.getByText('of 6,900')).toBeOnTheScreen();
  });

  it("the chip reads only today's row (a narrow query)", async () => {
    connect();
    const forDay = jest.spyOn(data, 'stepsForDay');
    const between = jest.spyOn(data, 'stepsBetween');
    await renderToday();
    await screen.findByLabelText('Steps: no steps yet');
    expect(forDay).toHaveBeenCalled();
    for (const [, date] of forDay.mock.calls) expect(date).toBe(today);
    expect(between).not.toHaveBeenCalled();
  });

  it("a profile zone that isn't the phone's shows the calm note", async () => {
    connect();
    const other = deviceTimeZone() === 'Pacific/Auckland' ? 'America/New_York' : 'Pacific/Auckland';
    useProfile.setState({ profile: { ...useProfile.getState().profile!, timezone: other } });
    await renderToday();
    expect(await screen.findByText("Steps use this phone's time zone")).toBeOnTheScreen();
  });

  it("fontScale 2 doesn't clip the chip row at 360 dp", async () => {
    mockDims.value = { width: 360, height: 840, scale: 2, fontScale: 2 };
    connect();
    data.saveDaySteps(db, { localDate: today, steps: 14812, source: 'health_connect' });
    await renderToday();
    const caption = await screen.findByText('Building your baseline · day 5 of 14');
    // The caption wraps under the row instead of being cut
    expect(caption.props.numberOfLines).toBeUndefined();
    // At large text the chips stack (accessibility sweep): every chip text keeps the user's size, capped
    // by the hero rule (1.6), with no shrinking to fit and no cut-off
    expect(StyleSheet.flatten(screen.getByTestId('stat-chips').props.style)).toMatchObject({ flexDirection: 'column' });
    for (const text of screen.getAllByTestId(/^chip-(value|sub)-/)) {
      expect(text.props.numberOfLines).toBeUndefined();
      expect(text.props.maxFontSizeMultiplier).toBe(1.6);
      expect(text.props.adjustsFontSizeToFit).toBeUndefined();
    }
  });
});
