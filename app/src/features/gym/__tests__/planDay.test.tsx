/**
 * The gym day on a custom training plan (training-plans.md §5, §7): with an active plan and the
 * server's `trainingPlans`, Start opens the plan's next day (its lifts, in its order, with its sets),
 * Finish saves the four plan fields, the next Start moves to the plan's next day, and the built-in
 * plan's number never moves. Without the flag, the built-in plan exactly as before. Synthetic names.
 */
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { resetSyncRuntime } from '@/data/sync';
import { useGymChoice } from '@/state/gymChoice';
import { useNetwork } from '@/state/network';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { nextSequenceNo } from '../data';
import { workoutSessions } from '../schema';
import { trainingPlans } from '../trainingPlansSchema';
import { copy } from '../copy';
import { clearDraft, DRAFT_KEY, loadDraft, possibleSlots } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import type { SlotId } from '../library';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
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

const T0 = new Date(2026, 10, 29, 12).getTime();
const ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;
let ids: number;

beforeEach(() => {
  setClock(() => T0);
  ids = 0;
  setIdSource(() => ID(++ids));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  useNetwork.getState().setOnline(true);
  db = createDb('memory');
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  resetAppConfig();
  useAppConfig.setState({ gymRepeats: true, trainingPlans: true });
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  useNetwork.getState().setOnline(null);
  Storage.removeItemSync(DRAFT_KEY);
  jest.restoreAllMocks();
});



const lift = (key: string, exerciseId: string, extra: Record<string, unknown> = {}) => ({
  key, exerciseId, sets: 2, optionalSets: 0, repMin: 8, repMax: 12, restSec: 75, warmup: false, progression: 'double', ...extra,
});
const insertPlan = () =>
  db.insert(trainingPlans)
    .values({
      clientId: 'p1',
      documentId: 'plandoc1',
      updatedAt: new Date(T0).toISOString(),
      deletedAt: null,
      name: 'Example plan',
      source: 'scratch',
      templateId: null,
      weeks: 4,
      days: [
        { key: 'a', name: 'Day A', warmupMin: 5, finisherMin: 0, lifts: [lift('a-row', 'seated-row'), lift('a-bridge', 'glute-bridge', { sets: 3, repMin: 10, repMax: 15 })] },
        { key: 'b', name: 'Day B', warmupMin: 5, finisherMin: 0, lifts: [lift('b-chest', 'chest-press')] },
      ],
      weekdays: null,
      lighterWeeks: [],
      weekSets: [],
      active: true,
      revision: 2,
    } as never)
    .run();

async function renderDay() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

async function finishWithOneSet(slot: string) {
  await expand(slot);
  // The first working set (the first lift started has warm-up rows before it: warmupSync)
  const at = loadDraft()!.exercises[slot as SlotId].sets.findIndex((x) => !x.warmup);
  await fireEvent.press(screen.getByTestId(`toggle-${slot}-${at}`));
  await fireEvent.press(screen.getByTestId('finish-save'));
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
}

it('Start opens the active plan’s day: its lifts in its order, its sets and reps, and no built-in slot', async () => {
  insertPlan();
  await renderDay();
  const d = loadDraft()!;
  expect(d.plan).toMatchObject({ planId: 'plandoc1', dayKey: 'a', revision: 2, weekNo: 1 });
  expect(possibleSlots(d)).toEqual(['seated-row', 'glute-bridge']);
  expect(screen.queryByTestId('row-leg-press')).toBeNull();
  // The header names the plan's day (user text, as written) and the plan's week
  expect(screen.getByText('Day A · Week 1')).toBeOnTheScreen();
  // The open card's target is the plan lift's own sets and rep range
  await expand('seated-row');
  expect(screen.getByText('2 sets · 8–12 reps')).toBeOnTheScreen();
  expect(d.exercises['glute-bridge' as never]).toMatchObject({ sets: [expect.objectContaining({ reps: 10 }), expect.anything(), expect.anything()] });
});

it('without trainingPlans, Start is the built-in plan, as before', async () => {
  insertPlan();
  useAppConfig.setState({ trainingPlans: false });
  await renderDay();
  const d = loadDraft()!;
  expect(d.plan).toBeUndefined();
  expect(possibleSlots(d)).toContain('leg-press');
});

it.each(['db-bench', 'barbell-bench-press', 'db-floor-press'])('a day whose lift is a swap or catalogue lift (%s) starts, renders and resumes, with live voice on the server (QA 2 on #855)', async (id) => {
  // The server announces live commands: a plan session publishes its snapshot, keyed by its own lifts (planVoice.test.ts)
  useAppConfig.setState({ liveCommands: true });
  db.insert(trainingPlans)
    .values({
      clientId: 'p2', documentId: 'plandoc2', updatedAt: new Date(T0).toISOString(), deletedAt: null, name: 'Example plan', source: 'scratch', templateId: null, weeks: 4,
      days: [{ key: 'a', name: 'Day A', warmupMin: 5, finisherMin: 0, lifts: [lift('a-one', id)] }],
      weekdays: null, lighterWeeks: [], weekSets: [], active: true, revision: 1,
    } as never)
    .run();
  const view = await renderDay();
  const d = loadDraft()!;
  expect(Object.keys(d.exercises)).toEqual([id]);
  // The barbell bench needs rack safeties, which this gym's rack isn't marked with: "Not set up" (skip)
  if (id === 'barbell-bench-press') expect(d.exercises[id as SlotId]).toMatchObject({ exercise: null, status: 'skip' });
  else {
    expect(possibleSlots(d)).toEqual([id]);
    await expand(id);
  }
  await view.unmount();
  await renderDay();
  expect(loadDraft()!.plan).toMatchObject({ planId: 'plandoc2' });
});

it('Finish saves the plan fields; the next Start is the plan’s next day; the built-in plan never moves', async () => {
  insertPlan();
  db.insert(workoutSessions)
    .values({ clientId: ID(900), documentId: 'd900', updatedAt: new Date(T0).toISOString(), localDate: '2026-11-28', startedAt: new Date(T0 - 86_400_000).toISOString(), endedAt: new Date(T0 - 86_000_000).toISOString(), sequenceNo: 5, planWeek: 2, sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 50, unit: 'kg', reps: 10, done: true }], cardio: [] } as never)
    .run();
  expect(nextSequenceNo(db)).toBe(6);
  const view = await renderDay();
  const clientId = loadDraft()!.clientId;
  await finishWithOneSet('seated-row');
  const row = db.select().from(workoutSessions).all().find((r) => r.clientId === clientId)!;
  expect(row).toMatchObject({ planId: 'plandoc1', planDay: 'a', planRevision: 2, planWeekNo: 1, sequenceNo: 5 });
  expect(nextSequenceNo(db)).toBe(6);
  await view.unmount();
  clearDraft();
  await renderDay();
  expect(loadDraft()!.plan).toMatchObject({ dayKey: 'b' });
});
