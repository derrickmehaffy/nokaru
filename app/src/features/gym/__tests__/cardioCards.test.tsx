/**
 * I1 on screen: the gym day's warm-up and finisher cards name the session's own cardio
 * machine, from its frozen snapshot. A bodyweight gym shows no machine wording; a hotel gym
 * with only a treadmill says treadmill; a big-box gym says treadmill too (equipment data 1.4). Drafts saved before this
 * change (v1 from the phase 1 APK, v2 from main) still load mid-workout with their timers.
 */
import { AppState, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, SLOTS } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { createGym, updateGym } from '@/features/gyms/data';
import type { EquipmentProfileValue } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { createDraft, DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import V1_DRAFT from './fixtures/draft-v1.json';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

// Sunday, Nov 29 2026, local noon: "today" is the 29th in every zone.
const T0 = new Date(2026, 10, 29, 12).getTime();
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const MACHINE_WORDS = /bike|elliptical|treadmill|machine|leg press|seated row/i;
const NO_HISTORY = Object.fromEntries((SLOTS as readonly string[]).map((s) => [s, null])) as never;
const TREADMILL_ONLY: EquipmentProfileValue = { dumbbells: { maxLb: 50 }, bench: { adjustable: false }, treadmill: { maxInclinePct: 12 } };

let db: Db;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setClock(() => Date.now());
  db = createDb('memory');
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  useGymChoice.getState().clear();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(
    (_t, _h: (s: AppStateStatus) => void) => ({ remove: jest.fn() }) as unknown as ReturnType<typeof AppState.addEventListener>,
  );
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
});

async function openGymDay() {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <GymDayScreen db={db} keepAwake={false} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  // The warm-up and finisher are collapsed rows (gym density F): a tap on each shows its explanation.
  await fireEvent.press(screen.getByTestId('warmup-card-toggle'));
  await fireEvent.press(screen.getByTestId('finisher-card-toggle'));
}

/** All the words in a card, joined. */
function cardWords(testID: string): string {
  return within(screen.getByTestId(testID))
    .queryAllByText(/./)
    .map((n) => [n.props.children].flat().join(''))
    .join(' | ');
}

describe('warm-up and finisher cards follow the gym', () => {
  it('a bodyweight gym: brisk walk or marching, and no machine named anywhere in either card', async () => {
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    await openGymDay();
    const warm = cardWords('warmup-card');
    const fin = cardWords('finisher-card');
    expect(warm).toContain('5 min brisk walk, marching or seated marching.');
    expect(warm).toContain('Then one easy practice set before bodyweight box squat.');
    expect(fin).toContain(
      'Finisher · 10 min brisk walk, marching or seated marching | Easy: you could chat in full sentences, or breathe comfortably | Moderate: you can talk, but not sing',
    );
    expect(warm).not.toMatch(MACHINE_WORDS);
    expect(fin).not.toMatch(MACHINE_WORDS);
  });

  it('a hotel gym with only a treadmill: the treadmill', async () => {
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_ONLY, isDefault: true });
    await openGymDay();
    expect(cardWords('warmup-card')).toContain('5 min easy treadmill.');
    expect(cardWords('warmup-card')).toContain('before goblet squat to a bench and one-arm dumbbell row; heavier lifts get a second.');
    expect(cardWords('finisher-card')).toContain('Finisher · 10 min easy treadmill');
    expect(cardWords('finisher-card')).not.toMatch(/bike|elliptical/i);
  });

  it('a big-box gym: the treadmill (equipment data 1.4), before leg press and seated row', async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    await openGymDay();
    expect(cardWords('warmup-card')).toContain('5 min easy treadmill.');
    expect(cardWords('warmup-card')).toContain('before leg press and seated row; heavier lifts get a second.');
    expect(cardWords('finisher-card')).toContain('Finisher · 10 min easy treadmill');
  });

  it('the snapshot decides: editing the gym mid-session leaves the cards alone', async () => {
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    await openGymDay();
    expect(cardWords('finisher-card')).toContain('easy treadmill');
    updateGym(db, g.clientId, { preset: 'bodyweight', equipment: PRESETS.bodyweight as EquipmentProfileValue });
    await screen.unmount();
    await openGymDay();
    expect(cardWords('finisher-card')).toContain('Finisher · 10 min easy treadmill');
    expect(loadDraft()!.equipment).toEqual(PRESETS['big-box']);
  });
});

describe('older drafts still load mid-workout with their timers', () => {
  it('a v2 draft saved by main (no cardio choice stored) reads its own snapshot and keeps its timers', async () => {
    const g = createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_ONLY, isDefault: true });
    const d = createDraft({
      clientId: 'd2000000-0000-4000-8000-000000000001',
      sequenceNo: 3,
      localDate: '2026-11-29',
      now: T0 - 20 * 60_000,
      gym: g,
      lastUsed: NO_HISTORY,
      last: {},
    });
    // Exactly the v2 shape main writes (main's drafts have no `suggested`): warm-up done, finisher
    // running with 4 minutes left.
    const { suggested: _suggested, ...mainShape } = d;
    const stored = {
      ...mainShape,
      warmup: { endAt: null, startedAt: null, doneMinutes: 5 },
      finisher: { endAt: T0 + 4 * 60_000, startedAt: T0 - 6 * 60_000, doneMinutes: null },
    };
    expect(Object.keys(stored).sort()).toEqual(
      ['busy', 'clientId', 'equipment', 'exercises', 'finisher', 'gymClientId', 'localDate', 'rest', 'sequenceNo', 'startedAt', 'v', 'warmup'],
    );
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(stored));
    // The gym changed since: the draft's snapshot still decides.
    updateGym(db, g.clientId, { equipment: PRESETS['big-box'] as EquipmentProfileValue });
    await openGymDay();
    expect(within(screen.getByTestId('warmup-card')).getByText('Warm-up cardio · done 5 min')).toBeOnTheScreen();
    expect(screen.getByTestId('finisher-card-remaining').props.children).toBe('4:00');
    expect(cardWords('finisher-card')).toContain('Finisher · 10 min easy treadmill');
    expect(loadDraft()).toMatchObject({ clientId: stored.clientId, finisher: stored.finisher, warmup: stored.warmup });
  });

  it('a v1 draft (phase 1 APK) loads at big-box: the treadmill, its warm-up still done', async () => {
    Storage.setItemSync(DRAFT_KEY, JSON.stringify({ ...V1_DRAFT, rest: null }));
    // A bodyweight default gym now exists; the v1 draft is still the phase 1 plan's big-box.
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    await openGymDay();
    expect(within(screen.getByTestId('warmup-card')).getByText('Warm-up cardio · done 5 min')).toBeOnTheScreen();
    expect(cardWords('warmup-card')).toContain('5 min easy treadmill.');
    expect(cardWords('finisher-card')).toContain('Finisher · 10 min easy treadmill');
    expect(loadDraft()).toMatchObject({ clientId: V1_DRAFT.clientId, warmup: V1_DRAFT.warmup, finisher: V1_DRAFT.finisher });
  });
});
