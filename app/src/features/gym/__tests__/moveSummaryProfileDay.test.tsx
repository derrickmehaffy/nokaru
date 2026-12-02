/**
 * Move's summary card follows the profile's day, not the phone's (useProfileToday, #259): the next
 * session's gym (a "This session" pick is for one day), the trip line (a trip ends after its last
 * day) and the readiness re-check (due 14 days after start-light answers).
 *
 * The profile is UTC and the time is 02:00 UTC on Dec 2, which is still Dec 1 (18:00) on a phone in
 * Los Angeles. Every case below differs between the two days, and expects Dec 2. `npm run test:tz`
 * runs this file in America/Los_Angeles (where the phone's day is Dec 1); in UTC or zones ahead of
 * it the phone's day is Dec 2 too and every case still holds.
 */
import { AppState, type AppStateStatus } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { createGym } from '@/features/gyms/data';
import { useGymChoice } from '@/state/gymChoice';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveTrip, TRIP_KEY } from '../gymToday';
import { MoveSummary } from '../MoveSummary';
import { profileToday } from '../profileDate';
import { localToday, READINESS_KEY, resetReadinessCache, setReadiness } from '../readiness';

let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));

/** 02:00 UTC on Dec 2: the profile's (UTC) Dec 2, and 18:00 on Dec 1 on a Los Angeles phone. */
const DEC2_0200Z = Date.parse('2026-12-02T02:00:00.000Z');
const PROFILE_DAY = '2026-12-02';
/** The phone's day in Los Angeles, where the cases below would go the other way. */
const PHONE_DAY_LA = '2026-12-01';

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const move = (db: Db) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>
      <MoveSummary db={db} onStart={jest.fn()} />
    </ThemeProvider>
  </SafeAreaProvider>
);

let db: Db;

beforeEach(() => {
  mockUuid = 0;
  setClock(() => DEC2_0200Z);
  db = createDb('memory');
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  Storage.removeItemSync(TRIP_KEY);
  Storage.removeItemSync(READINESS_KEY);
  resetReadinessCache();
  useGymChoice.getState().clear();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, _handler: (s: AppStateStatus) => void) => {
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  setClock(null);
  jest.restoreAllMocks();
  useGymChoice.getState().clear();
  useProfile.setState({ profile: null });
});

it("the setup: the profile's day is Dec 2; in Los Angeles the phone's is Dec 1", () => {
  expect(profileToday()).toBe(PROFILE_DAY);
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Los_Angeles') {
    expect(localToday(DEC2_0200Z)).toBe(PHONE_DAY_LA);
  }
});

describe("the next session's gym", () => {
  it('a "This session" pick made for the profile\'s Dec 2 is the gym', async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    const airport = createGym(db, { name: 'Airport', preset: 'hotel' });
    useGymChoice.getState().set(airport.clientId, PROFILE_DAY);
    await render(move(db));
    expect(screen.getByTestId('gym-chip')).toHaveTextContent(/Airport/);
  });

  it("a pick made for Dec 1 (the phone's day) is over: back to the default gym", async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    const airport = createGym(db, { name: 'Airport', preset: 'hotel' });
    useGymChoice.getState().set(airport.clientId, PHONE_DAY_LA);
    await render(move(db));
    expect(screen.getByTestId('gym-chip')).toHaveTextContent(/Downtown/);
  });
});

describe('the trip', () => {
  it("a trip until Dec 1 ended with the profile's Dec 1: no trip line, the default gym", async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    const away = createGym(db, { name: 'Away', preset: 'hotel' });
    saveTrip({ gymClientId: away.clientId, until: PHONE_DAY_LA });
    await render(move(db));
    expect(screen.queryByTestId('gym-trip')).toBeNull();
    expect(screen.getByTestId('gym-chip')).toHaveTextContent(/Downtown/);
  });

  it('a trip until Dec 2 is still on: the trip line and its gym', async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    const away = createGym(db, { name: 'Away', preset: 'hotel' });
    saveTrip({ gymClientId: away.clientId, until: PROFILE_DAY });
    await render(move(db));
    expect(screen.getByTestId('gym-trip')).toBeOnTheScreen();
    expect(screen.getByTestId('gym-chip')).toHaveTextContent(/Away/);
  });
});

describe('readiness', () => {
  it("start-light answers on Nov 18: the re-check is offered on the profile's Dec 2 (14 days; 13 on the phone's Dec 1)", async () => {
    setReadiness({ tier: 'caution', date: '2026-11-18', cleared: false, notes: { disease: false, joint: false } });
    await render(move(db));
    expect(screen.getByTestId('move-recheck')).toBeOnTheScreen();
  });

  it('answers on Nov 19 (13 days on the profile\'s Dec 2): not offered yet', async () => {
    setReadiness({ tier: 'caution', date: '2026-11-19', cleared: false, notes: { disease: false, joint: false } });
    await render(move(db));
    expect(screen.queryByTestId('move-recheck')).toBeNull();
  });

  it('"I\'ve checked with my doctor" is dated the profile\'s Dec 2', async () => {
    setReadiness({ tier: 'refer', date: '2026-01-01', cleared: false, notes: { disease: false, joint: false } });
    await render(move(db));
    await fireEvent.press(screen.getByTestId('move-held-cleared'));
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ cleared: true, date: PROFILE_DAY });
  });
});
