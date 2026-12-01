/**
 * The gym's dates follow the profile's time zone, not the phone's (QA 1 on v1.3.0): a session,
 * the readiness date and its re-check, and the incline walk's days. The profile here is UTC; the
 * split shows when the process runs in America/Los_Angeles (behind UTC: 00:05 UTC on Dec 1 is
 * still Nov 30 on the phone) or Pacific/Auckland (ahead: 10:30 UTC on Nov 30 is already near
 * midnight, 12:30 UTC is Dec 1 on the phone). `npm run test:tz` runs this file in both; in UTC
 * the two zones agree and every case still holds.
 */
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, type Profile } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import type { EquipmentProfileValue } from '@/features/gyms/schema';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { listSessions, nextSequenceNo, saveSession } from '../data';
import { clearDraft, DRAFT_KEY, toSessionInput } from '../draft';
import { GymDayScreen, initDraft } from '../GymDayScreen';
import { createWalkDraft, inclineInputs, nextLocalDay, pendingPainAsk, planWalk, saveWalk, WALK_KEY } from '../incline';
import { inclineFeedback } from '../inclineSchema';
import { MoveSummary } from '../MoveSummary';
import { profileNextDay, profileToday } from '../profileDate';
import { READINESS_KEY, resetReadinessCache, setReadiness } from '../readiness';
import { ReadinessGate } from '../ReadinessGate';
import type { WorkoutSet } from '../schema';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const MIN = 60_000;
/** 00:05 UTC on Dec 1: still Nov 30 in Los Angeles. */
const DEC1_0005Z = Date.parse('2026-12-01T00:05:00.000Z');
/** 12:30 UTC on Nov 30: already Dec 1 in Auckland. */
const NOV30_1230Z = Date.parse('2026-11-30T12:30:00.000Z');
const BIG_BOX = PRESETS['big-box'] as EquipmentProfileValue;

const setProfileZone = (timezone: string) =>
  useProfile.setState({ profile: { timezone, units: 'imperial', theme: 'dark' } as unknown as Profile });

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);

const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

/** `count` strength sessions in early November, so the next one is session count + 1. */
function strength(db: Db, count: number) {
  for (let i = 1; i <= count; i++) {
    const at = Date.parse('2026-11-01T18:00:00.000Z') + i * 86_400_000;
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      localDate: new Date(at).toISOString().slice(0, 10),
      startedAt: new Date(at).toISOString(),
      endedAt: new Date(at + 50 * MIN).toISOString(),
      sequenceNo: i,
      sets: [workingSet],
      cardio: [],
    });
  }
}

beforeEach(() => {
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(WALK_KEY);
  Storage.removeItemSync(READINESS_KEY);
  Storage.setItemSync('gym.stopSignsSeen', '1');
  clearDraft();
  resetReadinessCache();
  setProfileZone('UTC');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, _handler: (s: AppStateStatus) => void) => {
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  useProfile.setState({ profile: null });
});

describe('profileToday', () => {
  it('is the profile zone\'s date, whatever the phone says', () => {
    expect(profileToday(DEC1_0005Z)).toBe('2026-12-01');
    expect(profileToday(NOV30_1230Z)).toBe('2026-11-30');
    setProfileZone('America/Los_Angeles');
    expect(profileToday(DEC1_0005Z)).toBe('2026-11-30');
    setProfileZone('Pacific/Auckland');
    expect(profileToday(NOV30_1230Z)).toBe('2026-12-01');
  });

  it('without a profile it is the device\'s zone', () => {
    useProfile.setState({ profile: null });
    const t = DEC1_0005Z;
    const d = new Date(t);
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(profileToday(t)).toBe(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  });

  it('the next day is the profile\'s next day, across a daylight-saving change', () => {
    expect(profileToday(nextLocalDay(DEC1_0005Z))).toBe('2026-12-02');
    expect(profileToday(nextLocalDay(NOV30_1230Z))).toBe('2026-12-01');
    // New York's 25-hour Nov 1, 2026 (00:30 EDT): this time tomorrow would still be Nov 1
    const ny = 'America/New_York';
    expect(profileToday(profileNextDay(Date.parse('2026-11-01T04:30:00.000Z'), ny), ny)).toBe('2026-11-02');
    // and the night before its 23-hour Mar 8 (23:30 EST Mar 7): this time tomorrow would be Mar 9
    expect(profileToday(profileNextDay(Date.parse('2026-03-08T04:30:00.000Z'), ny), ny)).toBe('2026-03-08');
  });
});

describe('a session', () => {
  it.each([
    ['00:05 UTC on Dec 1', DEC1_0005Z, '2026-12-01'],
    ['12:30 UTC on Nov 30', NOV30_1230Z, '2026-11-30'],
  ])('started at %s saves localDate %s with a UTC profile', (_label, at, expected) => {
    jest.useFakeTimers({ now: at });
    const db = createDb('memory');
    const draft = initDraft(db);
    expect(draft.localDate).toBe(expected);
    saveSession(db, toSessionInput(draft, at + 50 * MIN));
    expect(listSessions(db, 1)[0].localDate).toBe(expected);
  });
});

describe('readiness', () => {
  it.each([
    ['00:05 UTC on Dec 1', DEC1_0005Z, '2026-12-01'],
    ['12:30 UTC on Nov 30', NOV30_1230Z, '2026-11-30'],
  ])('the check at %s is dated %s', async (_label, at, expected) => {
    jest.useFakeTimers({ now: at });
    await render(wrap(<ReadinessGate><></></ReadinessGate>));
    for (const id of ['symptoms', 'disease', 'active', 'joint', 'other']) {
      await fireEvent.press(screen.getByTestId(`q-${id}-no`));
    }
    await fireEvent.press(screen.getByTestId('ready-submit'));
    await fireEvent.press(screen.getByTestId('ready-continue'));
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ tier: 'start', date: expected });
  });

  it.each([
    ['00:05 UTC on Dec 1', DEC1_0005Z, '2026-12-01'],
    ['12:30 UTC on Nov 30', NOV30_1230Z, '2026-11-30'],
  ])('"I\'ve checked with my doctor" at %s is dated %s', async (_label, at, expected) => {
    jest.useFakeTimers({ now: at });
    setReadiness({ tier: 'refer', date: '2026-01-01', cleared: false, notes: { disease: false, joint: false } });
    await render(wrap(<MoveSummary db={createDb('memory')} onStart={jest.fn()} />));
    await fireEvent.press(screen.getByTestId('move-held-cleared'));
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ cleared: true, date: expected });
  });

  it.each([
    ['is due at 00:05 UTC on Dec 1', DEC1_0005Z, true],
    ['is not due yet at 12:30 UTC on Nov 30', NOV30_1230Z, false],
  ])('the re-check a year after Dec 1, 2025 %s', async (_label, at, due) => {
    jest.useFakeTimers({ now: at });
    setReadiness({ tier: 'start', date: '2025-12-01', cleared: false, notes: { disease: false, joint: false } });
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await act(async () => undefined);
    expect(screen.queryByTestId('recheck-due') !== null).toBe(due);
  });

  // Start light since Nov 17: 14 days on the profile's Dec 1 (Nov 30 on a Los Angeles phone, 13
  // days), 13 days on its Nov 30 (Dec 1 on an Auckland phone, 14 days). The profile's date decides.
  it.each([
    ['is offered at 00:05 UTC on Dec 1', DEC1_0005Z, true],
    ['is not offered yet at 12:30 UTC on Nov 30', NOV30_1230Z, false],
  ])('"Recheck how you feel" 14 days after start-light answers on Nov 17 %s', async (_label, at, due) => {
    jest.useFakeTimers({ now: at });
    setReadiness({ tier: 'caution', date: '2026-11-17', cleared: false, notes: { disease: false, joint: false } });
    await render(wrap(<MoveSummary db={createDb('memory')} onStart={jest.fn()} />));
    expect(screen.queryByTestId('move-recheck') !== null).toBe(due);
  });
});

describe('the incline walk', () => {
  /** A first walk started at `start` and saved at its end, rated easy. */
  function walk(db: Db, start: number) {
    strength(db, 12);
    const sequenceNo = nextSequenceNo(db);
    const plan = planWalk(db, { sequenceNo, equipment: BIG_BOX, now: start });
    const draft = createWalkDraft({ clientId: 'd0000000-0000-4000-8000-000000000001', sequenceNo, gymClientId: null, plan, now: start });
    const end = start + draft.blocks.reduce((a, b) => a + b.minutes, 0) * MIN;
    saveWalk(db, { draft, rating: 'easy', now: end });
    return { draft, end };
  }

  it('a walk late on Nov 30 UTC is on Nov 30, and the pain question is asked at 00:30 UTC on Dec 1', () => {
    const db = createDb('memory');
    const { draft, end } = walk(db, Date.parse('2026-11-30T22:30:00.000Z'));
    expect(profileToday(end)).toBe('2026-11-30');
    expect(draft.localDate).toBe('2026-11-30');
    expect(db.select().from(inclineFeedback).all()[0].localDate).toBe('2026-11-30');
    // Still Nov 30 on a Los Angeles phone, but the profile's day has turned.
    const later = Date.parse('2026-12-01T00:30:00.000Z');
    expect(pendingPainAsk(db, later)?.sessionClientId).toBe(draft.clientId);
    expect(inclineInputs(db, { planWeek: 5, now: later }).today).toBe('2026-12-01');
  });

  it('a walk at 09:30 UTC on Nov 30 is still the same day at 12:30 UTC, so nothing is asked yet', () => {
    const db = createDb('memory');
    const { draft, end } = walk(db, Date.parse('2026-11-30T09:30:00.000Z'));
    expect(profileToday(end)).toBe('2026-11-30');
    expect(draft.localDate).toBe('2026-11-30');
    expect(db.select().from(inclineFeedback).all()[0].localDate).toBe('2026-11-30');
    // Already Dec 1 on an Auckland phone, but the same day for the profile.
    expect(pendingPainAsk(db, NOV30_1230Z)).toBeNull();
    expect(inclineInputs(db, { planWeek: 5, now: NOV30_1230Z }).today).toBe('2026-11-30');
  });
});
