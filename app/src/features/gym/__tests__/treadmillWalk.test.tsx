/**
 * A treadmill walk for the warm-up and finisher (owner feedback 2026-12-30): its speed is prefilled
 * from the last walk and saved with the block, − / + change it, incline is never asked for (left
 * out: it changes as you go), and old sessions are never touched. Synthetic speeds.
 */
import { AppState, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { createGym } from '@/features/gyms/data';
import type { EquipmentProfileValue } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { lastCardioSpeed } from '../data';
import { cleanSpeed, createDraft, DRAFT_KEY, loadDraft, toSessionInput, upgradeDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { workoutSessions } from '../schema';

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


let seq = 0;
const past = (cardio: unknown[], startedAt: string, extra: Record<string, unknown> = {}) => {
  seq += 1;
  db.insert(workoutSessions)
    .values({
      clientId: `s${seq}`,
      documentId: `ds${seq}`,
      updatedAt: startedAt,
      localDate: startedAt.slice(0, 10),
      startedAt,
      endedAt: startedAt,
      sequenceNo: seq,
      planWeek: 1,
      sets: [{ exerciseId: 'goblet-squat', setIndex: 1, warmup: false, weight: 20, unit: 'kg', reps: 10, done: true }],
      cardio,
      ...extra,
    } as never)
    .run();
};

describe('the speed, as data', () => {
  it('a usable speed is one decimal within 0–25; anything else is none', () => {
    expect(cleanSpeed(3.04)).toBe(3);
    expect(cleanSpeed(25)).toBe(25);
    expect(cleanSpeed(26)).toBeUndefined();
    expect(cleanSpeed(-1)).toBeUndefined();
    expect(cleanSpeed('3')).toBeUndefined();
  });

  it('the last walk’s speed: the newest session with one, its finisher first; older sessions without one are skipped', () => {
    expect(lastCardioSpeed(db, 'mph')).toBeNull();
    past([{ kind: 'warmup', minutes: 5 }], '2026-11-20T10:00:00.000Z');
    expect(lastCardioSpeed(db, 'mph')).toBeNull();
    past([{ kind: 'warmup', minutes: 5, speed: 3.1 }, { kind: 'finisher', minutes: 10, speed: 3.3 }], '2026-11-25T10:00:00.000Z');
    past([{ kind: 'warmup', minutes: 5 }], '2026-11-27T10:00:00.000Z');
    expect(lastCardioSpeed(db, 'mph')).toBe(3.3);
    past([{ kind: 'warmup', minutes: 5, speed: 2.6 }], '2026-11-28T10:00:00.000Z', { deletedAt: '2026-11-28T11:00:00.000Z' });
    expect(lastCardioSpeed(db, 'mph')).toBe(3.3);
  });

  // Security on #1200: 3.1 mph is no 3.1 km/h
  it('a last speed saved in the other unit is none; one saved with no unit counts as the same', () => {
    past([{ kind: 'warmup', minutes: 5, speed: 3.2 }], '2026-11-20T10:00:00.000Z');
    expect(lastCardioSpeed(db, 'km/h')).toBe(3.2);
    past([{ kind: 'finisher', minutes: 10, speed: 5.4, speedUnit: 'km/h' }], '2026-11-25T10:00:00.000Z');
    expect(lastCardioSpeed(db, 'km/h')).toBe(5.4);
    // The last walk is in km/h: no older mph one is offered in its place
    expect(lastCardioSpeed(db, 'mph')).toBeNull();
    past([{ kind: 'warmup', minutes: 5, speed: 3.1, speedUnit: 'mph' }], '2026-11-27T10:00:00.000Z');
    expect(lastCardioSpeed(db, 'mph')).toBe(3.1);
    expect(lastCardioSpeed(db, 'km/h')).toBeNull();
  });

  it('a stored draft keeps a usable speed and drops a bad one', () => {
    const NONE = Object.fromEntries((SLOTS as readonly string[]).map((x) => [x, null])) as never;
    const d = createDraft({ clientId: 'c0000000-0000-4000-8000-000000000009', sequenceNo: 2, localDate: '2026-11-29', now: T0, gym: null, lastUsed: NONE, last: {} });
    const stored = JSON.parse(
      JSON.stringify({ ...d, warmup: { ...d.warmup, doneMinutes: 5, speed: 3.2, speedUnit: 'km/h' }, finisher: { ...d.finisher, speed: 99, speedUnit: 'km/h' } }),
    );
    const back = upgradeDraft(stored);
    expect(back?.warmup).toMatchObject({ speed: 3.2, speedUnit: 'km/h' });
    expect(back?.finisher.speed).toBeUndefined();
    expect(back?.finisher.speedUnit).toBeUndefined();
    // A unit that is neither is dropped; the speed stays
    const odd = upgradeDraft(JSON.parse(JSON.stringify({ ...d, warmup: { ...d.warmup, speed: 3.2, speedUnit: 'knots' } })));
    expect(odd?.warmup.speed).toBe(3.2);
    expect(odd?.warmup.speedUnit).toBeUndefined();
  });
});

describe('on the gym day, at a gym with a treadmill', () => {
  it('the warm-up shows the last walk’s speed and saves it with the block, with no incline', async () => {
    past([{ kind: 'finisher', minutes: 10, speed: 3.3 }], '2026-11-25T10:00:00.000Z');
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_ONLY, isDefault: true });
    await openGymDay();
    expect(screen.getByTestId('warmup-card-speed-value')).toHaveTextContent('Speed 3.3 mph · incline as you go');
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(loadDraft()!.warmup).toMatchObject({ doneMinutes: 5, speed: 3.3, speedUnit: 'mph' });
    const saved = toSessionInput(loadDraft()!, Date.now()).cardio;
    expect(saved).toEqual([{ kind: 'warmup', minutes: 5, speed: 3.3, speedUnit: 'mph' }]);
    expect(saved[0]).not.toHaveProperty('inclinePct');
  });

  it('− / + change it in 0.1 steps; with no walk before, the first tap sets a starting speed', async () => {
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_ONLY, isDefault: true });
    await openGymDay();
    expect(screen.getByTestId('finisher-card-speed-value')).toHaveTextContent(/^Speed: set it if you like/);
    await fireEvent.press(screen.getByTestId('finisher-card-speed-up'));
    expect(screen.getByTestId('finisher-card-speed-value')).toHaveTextContent('Speed 3.0 mph · incline as you go');
    await fireEvent.press(screen.getByTestId('finisher-card-speed-up'));
    await fireEvent.press(screen.getByTestId('finisher-card-speed-down'));
    await fireEvent.press(screen.getByTestId('finisher-card-speed-down'));
    expect(loadDraft()!.finisher).toMatchObject({ speed: 2.9, speedUnit: 'mph' });
  });

  it('a last walk saved in km/h isn’t offered while speeds show in mph', async () => {
    past([{ kind: 'finisher', minutes: 10, speed: 5.4, speedUnit: 'km/h' }], '2026-11-25T10:00:00.000Z');
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_ONLY, isDefault: true });
    await openGymDay();
    expect(screen.getByTestId('warmup-card-speed-value')).toHaveTextContent(/^Speed: set it if you like/);
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(toSessionInput(loadDraft()!, Date.now()).cardio).toEqual([{ kind: 'warmup', minutes: 5 }]);
  });

  it('started and left running (another app): the speed stays, and nothing is asked until it ends', async () => {
    past([{ kind: 'warmup', minutes: 5, speed: 2.7 }], '2026-11-25T10:00:00.000Z');
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_ONLY, isDefault: true });
    await openGymDay();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    expect(loadDraft()!.warmup).toMatchObject({ speed: 2.7, doneMinutes: null });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('elsewhere', () => {
  it('no speed on a gym without a treadmill, and nothing saved', async () => {
    past([{ kind: 'finisher', minutes: 10, speed: 3.3 }], '2026-11-25T10:00:00.000Z');
    createGym(db, { name: 'Bikes', preset: null, equipment: { dumbbells: { maxLb: 50 }, bike: {} } as EquipmentProfileValue, isDefault: true });
    await openGymDay();
    expect(screen.queryByTestId('warmup-card-speed')).toBeNull();
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(toSessionInput(loadDraft()!, Date.now()).cardio).toEqual([{ kind: 'warmup', minutes: 5 }]);
  });
});
