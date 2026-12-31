/**
 * The gym session review screen (SessionReview, /history/session/[clientId]): from a gym day in
 * History, and after Finish (`?done=1`, with Done). Read-only, from the saved row.
 */
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SLOTS, type Profile } from '@nokaru/shared';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import HistoryDayRoute from '@/app/history/[date]';
import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { createGym } from '@/features/gyms/data';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { candidatesFor, exerciseInfo } from '../library';
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { setHcForTests } from '@/features/health/hc';
import { TOTAL_KCAL_ASKED_KEY, WORKOUT_READS_ASKED_KEY } from '@/features/activity/enrichment';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { listOps } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { workoutSessions, type WorkoutSet } from '../schema';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/features/gyms/locale', () => ({ ...jest.requireActual('@/features/gyms/locale'), uses24hClock: () => true }));

const TZ = 'America/Los_Angeles';
const DAY = '2026-11-25';
const PROFILE = { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile;
const S1 = 'b1000000-0000-4000-8000-000000000001';
const S2 = 'b1000000-0000-4000-8000-000000000002';
const [A, B] = SLOTS;
const SWAP = candidatesFor(B).find((e) => !e.isMain)!.id;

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
const routes = {
  _layout: Root,
  move: () => null,
  'history/[date]': HistoryDayRoute,
  'history/session/[clientId]': SessionReviewRoute,
};

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});

beforeEach(() => {
  setClock(() => Date.parse(`2026-11-28T10:00:00-08:00`));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  const gym = createGym(db, { name: 'Iron Works', preset: 'big-box' });
  saveSession(db, {
    clientId: S1,
    localDate: DAY,
    startedAt: '2026-11-25T18:02:00.000-08:00',
    endedAt: '2026-11-26T02:54:00.000Z',
    sequenceNo: 4,
    sets: [
      set(A, 0, { warmup: true, weight: 45 }),
      set(A, 1),
      set(A, 2, { reps: 9 }),
      set(B, 1, { swapId: SWAP, weight: 25, reps: 12 }),
      set(B, 2, { swapId: SWAP, reps: null, done: false, weight: 25 }),
    ],
    cardio: [{ kind: 'warmup', minutes: 5 }],
    gymId: gym.clientId,
  });
  saveSession(db, {
    clientId: S2,
    localDate: DAY,
    startedAt: '2026-11-25T07:00:00.000-08:00',
    endedAt: '2026-11-25T07:25:00.000-08:00',
    sequenceNo: 4,
    sets: [],
    cardio: [{ kind: 'incline_walk', minutes: 25 }],
    gymId: null,
  });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  resetAppConfig();
});

it('a gym day in History lists its sessions in start order, and one opens its read-only review', async () => {
  await renderRouter(routes, { initialUrl: `/history/${DAY}` });
  const walk = await screen.findByTestId(`history-session-${S2}`);
  const gym = screen.getByTestId(`history-session-${S1}`);
  expect(walk).toHaveTextContent(/Incline walk · 25 min/);
  expect(gym).toHaveTextContent(/Gym session · 52 min · 3 sets/);
  const order = screen.getAllByTestId(/^history-session-/).map((n) => n.props.testID);
  expect(order).toEqual([`history-session-${S2}`, `history-session-${S1}`]);

  await fireEvent.press(gym);
  await screen.findByTestId('session-review');
  expect(screen).toHavePathname(`/history/session/${S1}`);
  expect(screen.getByText(/Full body · Week 2/)).toBeTruthy();
  expect(screen.getByText('At Iron Works')).toBeTruthy();
  expect(screen.getByTestId('session-review-time')).toHaveTextContent('18:02 – 18:54 · 52 min');
  expect(screen.getByTestId('session-review-totals')).toHaveTextContent(`2 of ${SLOTS.length} exercises · 3 of 4 sets · 1 warm\u2011up · Warm‑up 5 min`);
  expect(screen.getByTestId(`review-exercise-${A}`)).toHaveTextContent(/Warm‑up45 lb × 10Set 190 lb × 10Set 290 lb × 9/);
  expect(screen.getByTestId(`review-exercise-${B}`)).toHaveTextContent(new RegExp(`^2${exerciseInfo(SWAP)!.name}`));
  // Each exercise's header is one screen-reader stop, "2 of 3" not "2/3" (QA on #216)
  const head = screen.getByTestId(`review-head-${B}`);
  expect(head.props.accessible).toBe(true);
  expect(head.props.accessibilityLabel).toBe(`2. ${exerciseInfo(SWAP)!.name}, 1 of 2 sets done`);
  expect(head).toHaveTextContent(/1 of 2$/);
  expect(screen.getByTestId(`review-head-${A}`)).toHaveTextContent(/2 of 2$/);
  expect(screen.getByTestId(`review-swapped-${B}`)).toHaveTextContent(new RegExp(`Swapped from ${exerciseInfo(B)!.name}$`));
  expect(screen.getByTestId(`review-exercise-${B}`)).toHaveTextContent(/Set 125 lb × 12Set 2not done/);
  for (const slot of SLOTS.slice(2)) expect(screen.getByTestId(`review-skipped-${slot}`)).toHaveTextContent(/Skipped/);
  // Read-only: no inputs, and from History no Done (the header's Back)
  expect(screen.queryByTestId('session-review-done')).toBeNull();
  expect(screen.getByLabelText('Back')).toBeTruthy();
});

it('after Finish (?done=1) it has Done, which leaves for Move', async () => {
  await renderRouter(routes, { initialUrl: '/move' });
  await act(async () => router.push(`/history/session/${S1}?done=1`));
  await screen.findByTestId('session-review');
  expect(screen.queryByLabelText('Back')).toBeNull();
  await fireEvent.press(screen.getByTestId('session-review-done'));
  expect(screen).toHavePathname('/move');
});

it('cover, 3-button navigation: the frame clears the navigation bar, so Done is never under it', async () => {
  // Full screen over the tabs: a 48 dp bottom inset pads the frame, so the scroll stops above the bar.
  const NAV_BAR = 48;
  const metrics = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: NAV_BAR } };
  const NavBarRoot = () => (
    <SafeAreaProvider initialMetrics={metrics}>
      <Root />
    </SafeAreaProvider>
  );
  await renderRouter({ ...routes, _layout: NavBarRoot }, { initialUrl: '/move' });
  await act(async () => router.push(`/history/session/${S1}?done=1`));
  const frame = await screen.findByTestId('session-review');
  expect(StyleSheet.flatten(frame.props.style).paddingBottom).toBe(NAV_BAR);
  expect(frame).toContainElement(screen.getByTestId('session-review-done'));
});

it('a walk session lists only its cardio', async () => {
  await renderRouter(routes, { initialUrl: `/history/session/${S2}` });
  await screen.findByTestId('session-review-totals');
  expect(screen.getByTestId('session-review-totals')).toHaveTextContent('Incline walk 25 min');
  expect(screen.queryAllByTestId(/^review-skipped-/)).toHaveLength(0);
  expect(screen.getByTestId('review-cardio-incline_walk')).toHaveTextContent(/Incline walk25 min/);
});

it('a session that is not on this phone says so', async () => {
  await renderRouter(routes, { initialUrl: '/history/session/b1000000-0000-4000-8000-000000000009' });
  expect(await screen.findByTestId('session-review-missing')).toHaveTextContent("This session isn't on this phone.");
});

it('shows each set’s heart rate and the session’s numbers once Health Connect has them', async () => {
  setHcForTests({ hcStatus: async () => 'unavailable', grantedWorkoutReads: async () => new Set() });
  const row = db.select().from(workoutSessions).where(eq(workoutSessions.clientId, S1)).get()!;
  db.update(workoutSessions)
    .set({
      sets: row.sets.map((x) => (x.exerciseId === A && x.setIndex === 1 ? { ...x, hr: { avg: 128, max: 151, recoveryDrop: 24 } } : x)),
      enrichment: { avgHr: 131, maxHr: 162, activeKcal: 310, distanceM: null, from: ['com.huami.watch.hmwatchmanager'], readAt: '2026-11-26T03:00:00.000Z' },
    })
    .where(eq(workoutSessions.clientId, S1))
    .run();
  await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
  await screen.findByTestId('session-review-totals');
  expect(screen.getByText('128 avg · 151 max · −24 in 1 min')).toBeOnTheScreen();
  expect(screen.getByLabelText('Set 1: 90 pounds, 10 reps. Heart rate 128 average, 151 highest, fell 24 in the minute after')).toBeOnTheScreen();
  expect(screen.getAllByTestId(/^review-hr-/)).toHaveLength(1);
  expect(screen.getByText('Avg 131 bpm · max 162 · 310 kcal')).toBeOnTheScreen();
  expect(screen.getByText('from Zepp')).toBeOnTheScreen();
  setHcForTests(null);
});

describe('Health Connect\'s sheet: one line on why first, never from History (UX audit)', () => {
  const nothingGranted = (request: jest.Mock) =>
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set(), requestWorkoutReads: request, workoutWindowTotals: async () => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] }) });
  afterEach(() => {
    setHcForTests(null);
    Storage.removeItemSync(WORKOUT_READS_ASKED_KEY);
    Storage.removeItemSync(TOTAL_KCAL_ASKED_KEY);
  });

  it('a saved session from History: no line, no sheet', async () => {
    const request = jest.fn(async () => new Set());
    nothingGranted(request);
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    await screen.findByTestId('session-review-totals');
    await act(async () => {});
    expect(screen.queryByTestId('workout-reads-ask')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('right after Finish: the line, and the sheet only from Continue', async () => {
    const request = jest.fn(async () => new Set());
    nothingGranted(request);
    await renderRouter(routes, { initialUrl: `/history/session/${S1}?done=1` });
    expect(await screen.findByTestId('workout-reads-ask-why')).toHaveTextContent('Nokaru can add heart rate, calories and distance from Health Connect to your workouts.');
    expect(request).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('workout-reads-ask')).toBeNull());
  });
});

it('a watch that writes only a total: the session line labels it as including resting (#496)', async () => {
  setHcForTests({ hcStatus: async () => 'unavailable', grantedWorkoutReads: async () => new Set() });
  db.update(workoutSessions)
    .set({ enrichment: { avgHr: 131, maxHr: null, activeKcal: null, totalKcal: 402.4, distanceM: null, from: ['com.huami.watch.hmwatchmanager'], readAt: '2026-11-26T03:00:00.000Z' } })
    .where(eq(workoutSessions.clientId, S1))
    .run();
  await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
  await screen.findByTestId('session-review-totals');
  expect(screen.getByText('Avg 131 bpm · 402 kcal total, includes resting')).toBeOnTheScreen();
  expect(screen.queryByText(/402 kcal$/)).toBeNull();
  setHcForTests(null);
});

it('writes only the effort rating and, through its edit state, the sets: no inputs, and no other session or outbox writes', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs');
  const path = jest.requireActual<typeof import('path')>('path');
  for (const f of ['SessionReview.tsx', 'SessionRows.tsx', 'review.ts', 'reviewData.ts', 'SessionMuscles.tsx', 'sessionMuscles.ts', 'BodyFigure.tsx']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    expect([f, /TextInput|\.insert\(|\.update\(|\.delete\(|enqueue|saveSession/.test(src)]).toEqual([f, false]);
  }
  // Its side effects: reading Health Connect's heart rate for a finished session (design goal 6),
  // which goes out through gym/hrRereads.ts, and the effort rating (P13) through gym/sessionEffort.ts;
  // never an edit of what was logged
  const review = fs.readFileSync(path.join(__dirname, '..', 'SessionReview.tsx'), 'utf8');
  expect(review.match(/rereadGymNumbers\(/g)).toHaveLength(1);
  expect(review.match(/setSessionEffort\(/g)).toHaveLength(1);
  // "Did anything hurt?" (#994) is its own card: one note field, and its one write is setSomethingHurt
  expect(review.match(/<HurtCard\b/g)).toHaveLength(1);
  const hurt = fs.readFileSync(path.join(__dirname, '..', 'HurtCard.tsx'), 'utf8');
  expect(hurt).not.toMatch(/\.insert\(|\.update\(|\.delete\(|enqueue|saveSession|setSessionEffort/);
  expect(hurt.match(/<TextInput\b/g)).toHaveLength(1);
  expect(hurt.match(/setSomethingHurt\(/g)).toHaveLength(1);
  // The muscle map (P5) only reads: the body figure preference is set in Settings, never here
  for (const f of ['SessionReview.tsx', 'SessionMuscles.tsx', 'BodyFigure.tsx']) {
    expect([f, /setBodyFigure|Storage\./.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))]).toEqual([f, false]);
  }
  // Fixing the sets (spec 2026-12-02 §4): the review only switches to its edit state (one SessionEdit),
  // which writes through saveSessionEdit alone (one call, on Save), and that is one outbox update
  // carrying `sets` and, when Add a lift changed them, the supersets (mcp-past-sets.md §7b): never
  // the times, the plan fields, cardio or the effort
  expect(review.match(/<SessionEdit\b/g)).toHaveLength(1);
  expect(review).not.toMatch(/saveSessionEdit/);
  const edit = fs.readFileSync(path.join(__dirname, '..', 'SessionEdit.tsx'), 'utf8');
  expect(edit).not.toMatch(/\.insert\(|\.update\(|\.delete\(|enqueue|saveSession\(|setSessionEffort|rereadGymNumbers/);
  expect(edit.match(/saveSessionEdit\(/g)).toHaveLength(1);
  const save = fs.readFileSync(path.join(__dirname, '..', 'sessionEdit.ts'), 'utf8');
  expect(save).not.toMatch(/\.insert\(|\.update\(|\.delete\(|saveSession\(/);
  expect(save.match(/enqueue\(/g)).toHaveLength(1);
  // `sets` and, to a server that checks it, the revision the edit opened on (gym.md workout-sessions setsRev)
  expect(save).toMatch(/op: 'update', payload: \{ sets, \.\.\.groups, \.\.\.ifSetsRev \} \}/);
  expect(save).toMatch(/const groups = [^\n]*\? \{ supersets: pruneSupersets\([^\n]*\) \} : \{\};/);
  // A save refused as stale (StaleEditCard): its one write is Keep mine, the user's own saved sets
  // again (on the revision the phone has now); nothing else on the session, and no other write
  expect(review.match(/<StaleEditCard\b/g)).toHaveLength(1);
  const card = fs.readFileSync(path.join(__dirname, '..', 'StaleEditCard.tsx'), 'utf8');
  expect(card).not.toMatch(/TextInput|\.insert\(|\.update\(|\.delete\(|saveSession\(|setSessionEffort|rereadGymNumbers/);
  expect(card.match(/enqueue\(/g)).toHaveLength(1);
  expect(card).toMatch(/op: 'update', payload: \{ sets: stale\.sets, \.\.\.base \} \}/);
});

describe('muscles worked (P5, muscle-map.md §3)', () => {
  it('a finished session with sets: the figure beside the list, primary first, from done working sets only', async () => {
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    const card = await screen.findByTestId('review-muscles');
    expect(card).toContainElement(screen.getByTestId('body-figure', { includeHiddenElements: true }));
    // Leg press (quads; glutes, inner thighs) and the swap's own mapping (chest; front shoulders,
    // triceps): the warm-up and the undone set add nothing
    expect([A, SWAP]).toEqual(['leg-press', 'db-bench']);
    expect(screen.getByTestId('review-muscles-list')).toHaveTextContent('Chest · Quads · Front shoulders · Triceps · Glutes · Inner thighs');
    expect(card.props.accessibilityLabel).toBe('Muscles worked: mainly Chest, Quads; also Front shoulders, Triceps, Glutes, Inner thighs');
    // Above the exercises, under the summary
    const order = screen.getAllByTestId(/^(session-review-totals|review-muscles|review-exercise-.*)$/).map((n) => n.props.testID);
    expect(order.slice(0, 2)).toEqual(['session-review-totals', 'review-muscles']);
  });

  it('nothing for a walk, or a session with no done working sets', async () => {
    await renderRouter(routes, { initialUrl: `/history/session/${S2}` });
    await screen.findByTestId('session-review-totals');
    expect(screen.queryByTestId('review-muscles')).toBeNull();
    expect(screen.queryByTestId('body-figure')).toBeNull();
  });

  it('nothing when every set was a warm-up or not done', async () => {
    const S3 = 'b1000000-0000-4000-8000-000000000004';
    saveSession(db, {
      clientId: S3,
      localDate: DAY,
      startedAt: '2026-11-25T09:00:00.000-08:00',
      endedAt: '2026-11-25T09:20:00.000-08:00',
      sequenceNo: 5,
      sets: [set(A, 0, { warmup: true, weight: 45 }), set(A, 1, { done: false, reps: null }), set(B, 1, { done: false, reps: null })],
      cardio: [],
      gymId: null,
    });
    await renderRouter(routes, { initialUrl: `/history/session/${S3}` });
    await screen.findByTestId('session-review-totals');
    expect(screen.queryByTestId('review-muscles')).toBeNull();
  });
});

describe('effort (P13): "How hard was it overall?"', () => {
  const effortOf = (id: string) => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, id)).get()!.effort;
  const checked = (key: string) => screen.getByTestId(`review-effort-${key}`).props.accessibilityState?.checked;

  it('hidden entirely while the server does not announce sessionEffort: no chips, no question, no write', async () => {
    db.delete(outbox).run();
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    await screen.findByTestId('session-review-totals');
    expect(screen.queryByTestId('review-effort')).toBeNull();
    expect(screen.queryAllByTestId(/^review-effort-/)).toHaveLength(0);
    expect(screen.queryByText('How hard was it overall?')).toBeNull();
    expect(effortOf(S1)).toBeNull();
    expect(listOps(db)).toEqual([]);
  });

  it('with the flag: four chips; a tap saves the rating and queues one update; tapping it again clears it', async () => {
    useAppConfig.setState({ sessionEffort: true });
    db.delete(outbox).run(); // the creates have gone out
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    const group = await screen.findByTestId('review-effort-group');
    expect(group.props.accessibilityRole).toBe('radiogroup');
    expect(group.props.accessibilityLabel).toBe('How hard was it overall?');
    expect(screen.getByText('How hard was it overall?')).toBeOnTheScreen();
    for (const [key, name] of [['easy', 'Easy'], ['ok', 'OK'], ['hard', 'Hard'], ['veryHard', 'Very hard']]) {
      const chip = screen.getByTestId(`review-effort-${key}`);
      expect(chip.props.accessibilityRole).toBe('radio');
      expect(chip.props.accessibilityLabel).toBe(name);
      expect(checked(key)).toBe(false);
    }

    await fireEvent.press(screen.getByTestId('review-effort-hard'));
    expect(effortOf(S1)).toBe(7);
    // The review reads the row live: the chip follows the saved rating
    await waitFor(() => expect(checked('hard')).toBe(true));
    const ops = listOps(db);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'workout_sessions', clientId: S1, op: 'update', payload: { effort: 7 } });

    // Changed later, from the same review
    await fireEvent.press(screen.getByTestId('review-effort-veryHard'));
    expect(effortOf(S1)).toBe(9);
    await waitFor(() => expect(checked('veryHard')).toBe(true));
    expect(checked('hard')).toBe(false);

    // The selected chip again: not rated
    await fireEvent.press(screen.getByTestId('review-effort-veryHard'));
    expect(effortOf(S1)).toBeNull();
    await waitFor(() => expect(checked('veryHard')).toBe(false));
    expect(listOps(db)).toHaveLength(1);
    expect(listOps(db)[0].payload).toEqual({ effort: null });
    // The other session is untouched
    expect(effortOf(S2)).toBeNull();
  });

  it('after Finish too; a rating made on another app (6) shows as the nearest chip', async () => {
    useAppConfig.setState({ sessionEffort: true });
    db.update(workoutSessions).set({ effort: 6 }).where(eq(workoutSessions.clientId, S1)).run();
    await renderRouter(routes, { initialUrl: '/move' });
    await act(async () => router.push(`/history/session/${S1}?done=1`));
    await screen.findByTestId('review-effort-group');
    expect(checked('ok')).toBe(true);
    expect(['easy', 'hard', 'veryHard'].map(checked)).toEqual([false, false, false]);
    // Tapping the shown chip clears the rating, as with one made here
    await fireEvent.press(screen.getByTestId('review-effort-ok'));
    expect(effortOf(S1)).toBeNull();
  });

  it('History shows a rated session’s effort on its row and in its spoken label', async () => {
    db.update(workoutSessions).set({ effort: 7 }).where(eq(workoutSessions.clientId, S1)).run();
    await renderRouter(routes, { initialUrl: `/history/${DAY}` });
    const gym = await screen.findByTestId(`history-session-${S1}`);
    expect(gym).toHaveTextContent(/Gym session · 52 min · 3 sets · Effort 7/);
    expect(gym.props.accessibilityLabel).toMatch(/^Gym session · 52 min · 3 sets · Effort 7/);
    expect(screen.getByTestId(`history-session-${S2}`)).not.toHaveTextContent(/Effort/);
  });
});

describe('#994: "Did anything hurt?"', () => {
  const hurtOf = (id: string) => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, id)).get()!.somethingHurt;
  const checked = (key: string) => screen.getByTestId(`review-hurt-${key}`).props.accessibilityState?.checked;

  it('No and Yes as a radio group; Yes asks where and takes a note; each saves one update with somethingHurt alone', async () => {
    db.delete(outbox).run(); // the creates have gone out
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    const group = await screen.findByTestId('review-hurt-answer');
    expect(group.props.accessibilityRole).toBe('radiogroup');
    expect(group.props.accessibilityLabel).toBe('Did anything hurt?');
    expect(screen.queryByTestId('review-hurt-area')).toBeNull();

    await fireEvent.press(screen.getByTestId('review-hurt-no'));
    expect(hurtOf(S1)).toEqual({ answer: 'none' });
    await waitFor(() => expect(checked('no')).toBe(true));
    expect(listOps(db)).toHaveLength(1);
    expect(listOps(db)[0]).toMatchObject({ entity: 'workout_sessions', clientId: S1, op: 'update', payload: { somethingHurt: { answer: 'none' } } });

    await fireEvent.press(screen.getByTestId('review-hurt-yes'));
    await waitFor(() => expect(checked('yes')).toBe(true));
    expect(hurtOf(S1)).toEqual({ answer: 'yes', area: null, note: null });
    const areas = screen.getByTestId('review-hurt-area');
    expect(areas.props.accessibilityRole).toBe('radiogroup');
    await fireEvent.press(screen.getByTestId('review-hurt-area-knee'));
    expect(hurtOf(S1)).toMatchObject({ answer: 'yes', area: 'knee' });
    await waitFor(() => expect(checked('area-knee')).toBe(true));

    const note = screen.getByTestId('review-hurt-note');
    expect(note.props.maxLength).toBe(100);
    await fireEvent.changeText(note, '  sharp on the way down  ');
    await fireEvent(note, 'endEditing');
    expect(hurtOf(S1)).toEqual({ answer: 'yes', area: 'knee', note: 'sharp on the way down' });
    // One coalesced update per session, carrying only the answer
    expect(Object.keys(listOps(db).at(-1)!.payload as object)).toEqual(['somethingHurt']);

    // The selected Yes again clears the answer (not asked)
    await fireEvent.press(screen.getByTestId('review-hurt-yes'));
    expect(hurtOf(S1)).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('review-hurt-area')).toBeNull());
    expect(hurtOf(S2)).toBeNull();
  });
});

describe('a repeat (P14 phase 2, gym-repeats.md): its title names the repeated session, never a second "Session N"', () => {
  const R = 'b1000000-0000-4000-8000-000000000003';
  const repeat = (repeatOf: string) =>
    saveSession(db, {
      clientId: R,
      localDate: '2026-11-27',
      startedAt: '2026-11-27T18:00:00.000-08:00',
      endedAt: '2026-11-27T18:40:00.000-08:00',
      sequenceNo: 4,
      sets: [set(A, 1), set(A, 2)],
      cardio: [],
      repeatOf,
    });

  it('with its source on this phone: "Repeat of Nov 25" after the day', async () => {
    repeat(S1);
    await renderRouter(routes, { initialUrl: `/history/session/${R}` });
    await screen.findByTestId('session-review');
    expect(screen.getByText(/Repeat of Nov 25/)).toBeTruthy();
    expect(screen.queryByText(/Full body · Week 2/)).toBeNull();
  });

  it('with its source not on this phone (another device, deleted): just "Repeat" (gym-repeats.md §3)', async () => {
    repeat('b1000000-0000-4000-8000-00000000abcd');
    await renderRouter(routes, { initialUrl: `/history/session/${R}` });
    await screen.findByTestId('session-review');
    expect(screen.getByText(/· Repeat$/)).toBeTruthy();
    expect(screen.queryByText(/Session 4|Week 2/)).toBeNull();
  });

  it('a plan session keeps "Full body · Week 2"', async () => {
    repeat(S1);
    await renderRouter(routes, { initialUrl: `/history/session/${S1}` });
    await screen.findByTestId('session-review');
    expect(screen.getByText(/Full body · Week 2/)).toBeTruthy();
    expect(screen.queryByText(/Repeat · Session/)).toBeNull();
  });
});
