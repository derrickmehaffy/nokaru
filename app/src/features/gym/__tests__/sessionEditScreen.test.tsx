/**
 * Fixing a saved session from its review (SessionReview → SessionEdit, spec 2026-12-02 §4), by the
 * real tap path: Edit sets, change a set, Save (one outbox update with the whole sets), and the
 * review shows it at once. Cancel with changes asks once.
 */
import { BackHandler, DeviceEventEmitter, StyleSheet } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import { SLOTS, type Profile } from '@nokaru/shared';

import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { listOps } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { setHcForTests } from '@/features/health/hc';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { exerciseInfo } from '../library';
import { workoutSessions, type WorkoutSet } from '../schema';
import * as sessionEdit from '../sessionEdit';
import { clearStaleEdits, keepStaleEdit, staleEditOf } from '../staleEdits';
import { MAX_SETS } from '@nokaru/shared';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/features/gyms/locale', () => ({ ...jest.requireActual('@/features/gyms/locale'), uses24hClock: () => true }));
// The set-tick haptic (gym/haptics.ts) is the gym day's: SessionEdit's ticks never ask for one.
jest.mock('../haptics', () => ({ setTickHaptic: jest.fn() }));
const setTickHaptic = (jest.requireMock('../haptics') as { setTickHaptic: jest.Mock }).setTickHaptic;

const PROFILE = { timezone: 'America/Los_Angeles', units: 'imperial', theme: 'dark' } as unknown as Profile;
const S0 = 'b4000000-0000-4000-8000-000000000000';
const S1 = 'b4000000-0000-4000-8000-000000000001';
const S2 = 'b4000000-0000-4000-8000-000000000002';
const ENDED = '2026-11-26T02:54:00.000Z';
const [A, B] = SLOTS;
const HR = { avg: 128, max: 151, recoveryDrop: 24 };
const NAME_A = exerciseInfo(A)!.name;

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  doneAt: `2026-11-26T02:${String(10 + setIndex).padStart(2, '0')}:00.000Z`,
  hr: setIndex === 1 ? HR : null,
  ...o,
});
// A: a warm-up (o0), Set 1 (o1), Set 2 (o2), Set 3 not done (o3); B: one set (o4)
const SETS: WorkoutSet[] = [
  set(A, 0, { warmup: true, weight: 45 }),
  set(A, 1),
  set(A, 2, { reps: 9 }),
  set(A, 3, { done: false, reps: null, doneAt: null, hr: null }),
  set(B, 1, { weight: 50 }),
];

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
const routes = { _layout: Root, move: () => null, 'history/session/[clientId]': SessionReviewRoute };
const local = () => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, S1)).get()!;
const sentSets = () => (listOps(db)[0].payload as { sets: WorkoutSet[] }).sets;
/** Cancel with changes asks "Discard changes?" in the app's own sheet (ConfirmSheet); null when it's closed. */
const discardAsk = () => screen.queryByTestId('edit-discard-confirm-panel');
const pressDiscardAsk = (name: string) => fireEvent.press(within(screen.getByTestId('edit-discard-confirm-panel')).getByRole('button', { name }));

async function openEdit() {
  await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
  await fireEvent.press(await screen.findByTestId('session-review-edit'));
  await screen.findByTestId('session-edit');
}

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  setHcForTests({ hcStatus: async () => 'unavailable', grantedWorkoutReads: async () => new Set() });
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  // An earlier session at 95 × 10: S1's 90s are no personal best
  saveSession(db, {
    clientId: S0,
    localDate: '2026-11-20',
    startedAt: '2026-11-20T18:00:00.000-08:00',
    endedAt: '2026-11-20T19:00:00.000-08:00',
    sequenceNo: 3,
    sets: [set(A, 1, { weight: 95 }), set(A, 2, { weight: 95 })],
    cardio: [],
    gymId: null,
  });
  saveSession(db, {
    clientId: S1,
    localDate: '2026-11-25',
    startedAt: '2026-11-25T18:02:00.000-08:00',
    endedAt: ENDED,
    sequenceNo: 4,
    sets: SETS,
    cardio: [{ kind: 'warmup', minutes: 5 }],
    gymId: null,
  });
  db.delete(outbox).run(); // the creates have gone out
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  setHcForTests(null);
  resetAppConfig();
  jest.restoreAllMocks();
});

it('review → Edit sets → Set 2’s weight → Save: one update with the whole sets, only Set 2 changed', async () => {
  await openEdit();
  // Every control has a spoken label; Save and Cancel are pinned below the list
  // A weighted set's weight target also opens its ⋯ actions (#544 follow-up): said so
  expect(screen.getByTestId('row-weight-edit-o2').props.accessibilityLabel).toBe('Set 2, 90 pounds, change weight, more options');
  expect(screen.getByTestId('row-weight-edit-o2').props.accessibilityHint).toBe("Opens a sheet to change this set's weight, with its other options");
  expect(screen.getByTestId('row-weight-edit-o0').props.accessibilityLabel).toBe('Warm-up 1, 45 pounds, change weight, more options');
  expect(screen.getByTestId('edit-done-o2').props.accessibilityLabel).toBe(`${NAME_A} Set 2`);
  expect(screen.queryByTestId('edit-more-o2')).toBeNull();
  expect(screen.getByTestId(`edit-add-${A}`).props.accessibilityLabel).toBe(`Add a set to ${NAME_A}`);
  expect(screen.getByTestId('edit-save').props.accessibilityLabel).toBe('Save');
  expect(screen.getByTestId('edit-cancel').props.accessibilityLabel).toBe('Cancel');

  await fireEvent.press(screen.getByTestId('row-weight-edit-o2'));
  const sheet = screen.getByTestId('set-weight-sheet-body');
  expect(screen.getByTestId('set-weight-sheet-title')).toHaveTextContent(`${NAME_A} · Set 2`);
  // No lift weight to mention in a saved session
  expect(screen.queryByTestId('set-weight-sheet-note')).toBeNull();
  await fireEvent.press(within(sheet).getByLabelText('Set 2 weight up 5 pounds'));
  await fireEvent.press(screen.getByTestId('set-weight-sheet-done'));
  expect(screen.getByTestId('row-weight-value-edit-o2')).toHaveTextContent('95 lb');
  expect(listOps(db)).toEqual([]); // nothing written before Save

  await fireEvent.press(screen.getByTestId('edit-save'));
  await screen.findByTestId('session-review');
  expect(screen.queryByTestId('session-edit')).toBeNull();
  const ops = listOps(db);
  expect(ops).toHaveLength(1);
  expect(ops[0]).toMatchObject({ entity: 'workout_sessions', clientId: S1, op: 'update' });
  expect(Object.keys(ops[0].payload as object)).toEqual(['sets']);
  const sent = sentSets();
  expect(sent).toHaveLength(SETS.length);
  sent.forEach((s, i) => expect(JSON.stringify(s)).toBe(JSON.stringify(i === 2 ? { ...SETS[2], weight: 95 } : SETS[i])));
  // The review reads the row live: Set 2 shows its new weight
  await waitFor(() => expect(screen.getByTestId(`review-exercise-${A}`)).toHaveTextContent(/Set 190 lb × 10.*Set 295 lb × 9Set 3not done/));
});

it('remove a set (a setIndex gap), add a set, and warm-up ⇄ working, from the ⋯ actions in the set’s sheet', async () => {
  await openEdit();
  // Remove Set 1 (setIndex 1): its weight target opens its sheet, the ⋯ actions under the weight
  await fireEvent.press(screen.getByTestId('row-weight-edit-o1'));
  expect(screen.getByTestId('set-weight-sheet-title')).toHaveTextContent(`${NAME_A} · Set 1`);
  await fireEvent.press(screen.getByTestId('edit-remove-o1'));
  expect(screen.queryByTestId('set-weight-sheet')).toBeNull();
  expect(screen.queryByTestId('edit-set-o1')).toBeNull();
  // The old Set 2 is now numbered Set 1
  expect(screen.getByTestId('row-weight-edit-o2').props.accessibilityLabel).toBe('Set 1, 90 pounds, change weight, more options');
  // The warm-up becomes a working set
  await fireEvent.press(screen.getByTestId('row-weight-edit-o0'));
  expect(screen.getByTestId('edit-kind-o0').props.accessibilityLabel).toBe('Make it a working set');
  await fireEvent.press(screen.getByTestId('edit-kind-o0'));
  // A lift's only set can't be removed (that is removing the exercise)
  await fireEvent.press(screen.getByTestId('row-weight-edit-o4'));
  expect(screen.queryByTestId('edit-remove-o4')).toBeNull();
  expect(screen.getByTestId('edit-kind-o4').props.accessibilityLabel).toBe('Make it a warm-up');
  await fireEvent.press(screen.getByTestId('set-weight-sheet-done'));
  // Add a set to A: setIndex 4, the weight of the set above
  await fireEvent.press(screen.getByTestId(`edit-add-${A}`));
  expect(screen.getByTestId('row-weight-value-edit-a1')).toHaveTextContent('90 lb');
  await fireEvent.press(screen.getByTestId('edit-done-a1'));

  await fireEvent.press(screen.getByTestId('edit-save'));
  await screen.findByTestId('session-review');
  const a = sentSets().filter((s) => s.exerciseId === A);
  expect(a.map((s) => [s.setIndex, s.warmup, s.done])).toEqual([
    [0, false, true],
    [2, false, true],
    [3, false, false],
    [4, false, true],
  ]);
  expect(a[0]).toEqual({ ...SETS[0], warmup: false });
  expect(a[3]).toMatchObject({ weight: 90, reps: 9, doneAt: ENDED, hr: null });
});

it('tick and untick: a newly done set takes the session’s end as doneAt; an unticked one clears doneAt and hr', async () => {
  await openEdit();
  await fireEvent.press(screen.getByTestId('edit-done-o3'));
  expect(screen.getByTestId('edit-done-o3').props.accessibilityState).toMatchObject({ checked: true });
  await fireEvent.press(screen.getByTestId('edit-done-o1'));
  await fireEvent.press(within(screen.getByTestId('edit-set-o1')).getByLabelText('Set 1 reps up')); // an undone set's reps aren't saved
  await fireEvent.press(screen.getByTestId('edit-save'));
  await screen.findByTestId('session-review');
  const sent = sentSets();
  expect(sent[3]).toEqual({ ...SETS[3], done: true, reps: 9, doneAt: ENDED, hr: null });
  expect(sent[1]).toEqual({ ...SETS[1], done: false, reps: null, doneAt: null, hr: null });
  // A working set ticked (o3) and one unticked (o1) in SessionEdit: no haptic.
  expect(setTickHaptic).not.toHaveBeenCalled();
});

it('Cancel with no changes leaves at once; with changes it asks once, and Discard writes nothing', async () => {
  await openEdit();
  await fireEvent.press(screen.getByTestId('edit-cancel'));
  expect(discardAsk()).toBeNull();
  await screen.findByTestId('session-review');

  await fireEvent.press(screen.getByTestId('session-review-edit'));
  await fireEvent.press(screen.getByTestId('edit-done-o2'));
  // Keep editing: still here, the change kept
  await fireEvent.press(screen.getByTestId('edit-cancel'));
  expect(screen.getAllByTestId('edit-discard-confirm-panel')).toHaveLength(1);
  expect(within(discardAsk()!).getByText('Discard changes?')).toBeOnTheScreen();
  await pressDiscardAsk('Keep editing');
  expect(discardAsk()).toBeNull();
  expect(screen.getByTestId('session-edit')).toBeOnTheScreen();
  expect(screen.getByTestId('edit-done-o2').props.accessibilityState).toMatchObject({ checked: false });
  // Discard: back to the review, nothing written
  await fireEvent.press(screen.getByTestId('edit-cancel'));
  await pressDiscardAsk('Discard');
  await screen.findByTestId('session-review');
  expect(listOps(db)).toEqual([]);
  expect(local().sets).toEqual(SETS);
});

it('Save with nothing changed writes nothing; a double tap saves once', async () => {
  await openEdit();
  await fireEvent.press(screen.getByTestId('edit-save'));
  await screen.findByTestId('session-review');
  expect(listOps(db)).toEqual([]);

  await fireEvent.press(screen.getByTestId('session-review-edit'));
  await fireEvent.press(screen.getByTestId('edit-done-o3'));
  const save = screen.getByTestId('edit-save');
  await act(async () => {
    fireEvent.press(save);
    fireEvent.press(save);
  });
  await screen.findByTestId('session-review');
  expect(listOps(db)).toHaveLength(1);
});

it('personal bests follow the edit: the review shows the badge once the sets beat the earlier session', async () => {
  await openEdit();
  for (const key of ['o1', 'o2']) {
    await fireEvent.press(screen.getByTestId(`row-weight-edit-${key}`));
    const sheet = screen.getByTestId('set-weight-sheet-body');
    await fireEvent.changeText(within(sheet).getByTestId('set-weight-sheet-field'), '100');
    await fireEvent.press(screen.getByTestId('set-weight-sheet-done'));
  }
  expect(screen.queryByTestId(`review-pb-${A}`)).toBeNull();
  await fireEvent.press(screen.getByTestId('edit-save'));
  expect(await screen.findByTestId(`review-pb-${A}`)).toBeOnTheScreen();
});

it('offline: Save works as usual (saved on the phone, queued)', async () => {
  useNetwork.setState({ online: false });
  await openEdit();
  await fireEvent.press(screen.getByTestId('edit-done-o3'));
  await fireEvent.press(screen.getByTestId('edit-save'));
  await screen.findByTestId('session-review');
  expect(local().sets[3].done).toBe(true);
  expect(listOps(db)).toHaveLength(1);
  expect(listOps(db)[0].status).toBe('pending');
});

it('only a finished session with sets has Edit sets', async () => {
  saveSession(db, {
    clientId: S2,
    localDate: '2026-11-25',
    startedAt: '2026-11-25T07:00:00.000-08:00',
    endedAt: '2026-11-25T07:25:00.000-08:00',
    sequenceNo: 4,
    sets: [],
    cardio: [{ kind: 'incline_walk', minutes: 25 }],
    gymId: null,
  });
  await renderRouter(routes, { initialUrl: `/history/session/${S2}` });
  await screen.findByTestId('session-review-totals');
  expect(screen.queryByTestId('session-review-edit')).toBeNull();

  db.update(workoutSessions).set({ endedAt: null }).where(eq(workoutSessions.clientId, S1)).run();
  await act(async () => router.replace(`/history/session/${S1}`));
  await screen.findByTestId(`review-exercise-${A}`);
  expect(screen.queryByTestId('session-review-edit')).toBeNull();
});

it("the weight sheet grows by what the keyboard covers, so a typed weight stays in sight (device pass)", async () => {
  await openEdit();
  await fireEvent.press(screen.getByTestId('row-weight-edit-o2'));
  expect(screen.queryByTestId('set-weight-sheet-keyboard-room')).toBeNull();
  await act(async () => {
    DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300, screenY: 540, screenX: 0, width: 360 } });
  });
  // What the keyboard covers, less what the sheet keeps under its content anyway (32 dp), plus an 8 dp gap
  const room = StyleSheet.flatten(screen.getByTestId('set-weight-sheet-keyboard-room').props.style) as { height: number };
  expect(room.height).toBe(300 - 32 + 8);
  await act(async () => {
    DeviceEventEmitter.emit('keyboardDidHide', {});
  });
  expect(screen.queryByTestId('set-weight-sheet-keyboard-room')).toBeNull();
});

it("an assisted lift's sets read as help in the edit too (QA 1 on #509)", async () => {
  db.update(workoutSessions)
    .set({ sets: SETS.map((x) => (x.exerciseId === B ? { ...x, exerciseId: 'lat-pulldown', swapId: 'assisted-pullup', weight: 30 } : x)) })
    .where(eq(workoutSessions.clientId, S1))
    .run();
  await openEdit();
  expect(screen.getByTestId('row-weight-value-edit-o4')).toHaveTextContent('30 lb of help');
  expect(screen.getByTestId('row-weight-edit-o4').props.accessibilityLabel).toBe('Set 1, 30 pounds of help, change help, more options');
  // A loaded lift's stay plain
  expect(screen.getByTestId('row-weight-value-edit-o2')).toHaveTextContent(/^90 lb$/);
});

it('a double tap on Save saves once: the second tap, before the first save resolves, does nothing', async () => {
  const real = jest.requireActual<typeof sessionEdit>('../sessionEdit').saveSessionEdit;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const save = jest.spyOn(sessionEdit, 'saveSessionEdit').mockImplementation(async (...args) => {
    await gate; // the first save is still writing when the second tap lands
    return real(...args);
  });
  await openEdit();
  await fireEvent.press(screen.getByTestId('edit-done-o3'));
  const button = screen.getByTestId('edit-save');
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await screen.findByTestId('session-review');
  expect(save).toHaveBeenCalledTimes(1);
  expect(listOps(db)).toHaveLength(1);
});

it('with MAX_SETS sets in the session, no lift offers "Add a set"', async () => {
  const full = SLOTS.flatMap((slot) => Array.from({ length: MAX_SETS / SLOTS.length }, (_, i) => set(slot, i, { hr: null })));
  db.update(workoutSessions).set({ sets: full }).where(eq(workoutSessions.clientId, S1)).run();
  await openEdit();
  expect(screen.queryAllByTestId(/^edit-add-(?!lift)/)).toHaveLength(0);
  // One removed: Add a set is back for every lift
  await fireEvent.press(screen.queryByTestId('edit-more-o9') ?? screen.getByTestId('row-weight-edit-o9'));
  await fireEvent.press(screen.getByTestId('edit-remove-o9'));
  expect(screen.queryAllByTestId(/^edit-add-(?!lift)/)).toHaveLength(SLOTS.length);
});

describe('Android Back while editing is Cancel', () => {
  // Android's BackHandler: the newest handler is asked first, and the first to return true wins
  type Handler = () => boolean | null | undefined;
  let handlers: Handler[] = [];
  beforeEach(() => {
    handlers = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
      handlers.push(h as Handler);
      return { remove: () => void (handlers = handlers.filter((x) => x !== h)) };
    });
  });
  const pressBack = async () => {
    let taken = false;
    await act(async () => {
      taken = [...handlers].reverse().some((h) => h() === true);
    });
    return taken;
  };

  it('with no changes it closes the edit at once, to the review', async () => {
    await openEdit();
    expect(await pressBack()).toBe(true);
    await screen.findByTestId('session-review');
    expect(screen.queryByTestId('session-edit')).toBeNull();
    expect(discardAsk()).toBeNull();
  });

  it('with a change it asks "Discard changes?" once; Keep editing stays, Discard leaves and writes nothing', async () => {
    await openEdit();
    await fireEvent.press(screen.getByTestId('edit-done-o2'));
    expect(await pressBack()).toBe(true);
    expect(screen.getAllByTestId('edit-discard-confirm-panel')).toHaveLength(1);
    expect(within(discardAsk()!).getByText('Discard changes?')).toBeOnTheScreen();
    await pressDiscardAsk('Keep editing');
    expect(discardAsk()).toBeNull();
    expect(screen.getByTestId('session-edit')).toBeOnTheScreen();
    expect(screen.getByTestId('edit-done-o2').props.accessibilityState).toMatchObject({ checked: false });
    expect(await pressBack()).toBe(true);
    await pressDiscardAsk('Discard');
    await screen.findByTestId('session-review');
    expect(listOps(db)).toEqual([]);
  });

  it('a sheet open over the edit takes Back first (it closes, the edit stays)', async () => {
    await openEdit();
    await fireEvent.press(screen.getByTestId('edit-done-o2'));
    await fireEvent.press(screen.getByTestId('row-weight-edit-o2'));
    expect(screen.getByTestId('edit-remove-o2')).toBeOnTheScreen();
    expect(await pressBack()).toBe(true);
    expect(screen.queryByTestId('edit-remove-o2')).toBeNull();
    expect(screen.getByTestId('session-edit')).toBeOnTheScreen();
    expect(discardAsk()).toBeNull();
  });
});

describe('a save refused as stale (gym.md workout-sessions setsRev; the PM after QA 2 on #842)', () => {
  const stale = (sets: WorkoutSet[]) => keepStaleEdit(S1, { sets, at: '2026-11-28T17:40:00.000Z' });
  const mine = SETS.map((s) => (s.setIndex === 2 && s.exerciseId === A ? { ...s, weight: 120 } : s));
  beforeEach(() => {
    clearStaleEdits();
    // The phone has the newer sets (Claude's) and their revision; the documentId: on the server
    db.update(workoutSessions).set({ documentId: 'doc-s1', setsRev: 3 }).where(eq(workoutSessions.clientId, S1)).run();
  });
  afterEach(() => {
    clearStaleEdits();
    useAppConfig.setState({ setsPrecondition: false });
  });

  it('says the edit wasn’t saved and when, with Edit sets, Keep mine and Dismiss; none without one', async () => {
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    await screen.findByTestId('session-review');
    expect(screen.queryByTestId('stale-edit')).toBeNull();
    await act(async () => stale(mine));
    const card = await screen.findByTestId('stale-edit');
    expect(card).toHaveTextContent(/Your edit wasn’t saved/);
    // 17:40Z is 09:40 in the profile's zone, on the 24-hour clock
    expect(card).toHaveTextContent(/your changes from 09:40 weren’t saved\. It now shows the newer sets\./);
    expect(screen.getByTestId('stale-edit-keep').props.accessibilityHint).toBe('Replaces the newer sets with the ones you saved');
    await fireEvent.press(screen.getByTestId('stale-edit-dismiss'));
    expect(screen.queryByTestId('stale-edit')).toBeNull();
    expect(staleEditOf(S1)).toBeNull();
    // Nothing was sent: the newer sets stay
    expect(listOps(db)).toEqual([]);
  });

  it('Keep mine sends the saved sets on the revision the phone has now, and the card goes', async () => {
    useAppConfig.setState({ setsPrecondition: true });
    stale(mine);
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    await fireEvent.press(await screen.findByTestId('stale-edit-keep'));
    await waitFor(() => expect(screen.queryByTestId('stale-edit')).toBeNull());
    expect(listOps(db)).toHaveLength(1);
    expect(listOps(db)[0].payload).toEqual({ sets: mine, ifSetsRev: 3 });
    expect(staleEditOf(S1)).toBeNull();
  });

  it('Edit sets opens on the newer sets and sends their revision; saving there clears the card', async () => {
    useAppConfig.setState({ setsPrecondition: true });
    stale(mine);
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    await fireEvent.press(await screen.findByTestId('stale-edit-review'));
    await screen.findByTestId('session-edit');
    await fireEvent.press(screen.getByTestId('edit-done-o3'));
    await fireEvent.press(screen.getByTestId('edit-save'));
    await screen.findByTestId('session-review');
    expect(listOps(db)[0].payload).toMatchObject({ ifSetsRev: 3 });
    expect(screen.queryByTestId('stale-edit')).toBeNull();
    expect(staleEditOf(S1)).toBeNull();
  });
});

describe('Change lift and Add a lift (mcp-past-sets.md §7)', () => {
  it('Change lift makes a plan slot a swap on every set; Add a lift adds one done set; Save sends both', async () => {
    useAppConfig.setState({ supersets: true });
    await openEdit();
    await fireEvent.press(screen.getByTestId(`edit-change-lift-${A}`));
    await fireEvent.press(await screen.findByTestId('picker-lift-barbell-back-squat'));
    // The lifts may count weight differently: keep the weights
    const keep = screen.queryByTestId('edit-change-lift-keep');
    if (keep) await fireEvent.press(keep);
    await fireEvent.press(screen.getByTestId('edit-add-lift'));
    await fireEvent.press(await screen.findByTestId('picker-lift-chest-dip'));
    // Both lifts have a done working set, so it asks about a superset first
    await fireEvent.press(await screen.findByTestId('edit-add-lift-alone'));
    await fireEvent.press(screen.getByTestId('edit-save'));
    await waitFor(() => expect(listOps(db)).toHaveLength(1));
    const sent = sentSets();
    expect(sent.filter((s) => s.exerciseId === A).every((s) => s.swapId === 'barbell-back-squat')).toBe(true);
    expect(sent.at(-1)).toMatchObject({ exerciseId: 'chest-dip', setIndex: 0, done: true, warmup: false });
    expect(sent.filter((s) => s.exerciseId === B)).toEqual(SETS.filter((s) => s.exerciseId === B));
  });

  it('with a server that keeps no supersets, Add a lift asks nothing and adds the lift on its own', async () => {
    useAppConfig.setState({ supersets: false });
    await openEdit();
    await fireEvent.press(screen.getByTestId('edit-add-lift'));
    await fireEvent.press(await screen.findByTestId('picker-lift-chest-dip'));
    expect(screen.queryByTestId('edit-add-lift-alone')).toBeNull();
    await fireEvent.press(screen.getByTestId('edit-save'));
    await waitFor(() => expect(listOps(db)).toHaveLength(1));
    expect(sentSets().at(-1)).toMatchObject({ exerciseId: 'chest-dip', done: true });
    expect(Object.keys(listOps(db)[0].payload as object)).not.toContain('supersets');
  });

  it('a session over 30 days back has neither (as the connector)', async () => {
    setClock(() => Date.parse('2027-01-10T10:00:00-08:00'));
    await openEdit();
    expect(screen.queryByTestId(`edit-change-lift-${A}`)).toBeNull();
    expect(screen.queryByTestId('edit-add-lift')).toBeNull();
  });
});
