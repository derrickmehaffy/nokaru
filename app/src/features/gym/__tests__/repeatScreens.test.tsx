/**
 * "Do this again" through the real tap path: the review's button (only on a saved gym session, not a
 * walk, and not while another gym session is open), its one-line fill choice, the gym day it opens
 * (the "Repeat · Session" header, the gates as for a plan session), Move's Next and Resume, and the cover at
 * 1× and 2× (Set 1 above the fold; the choice's targets at least 48 dp).
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { render } from '@testing-library/react-native';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, type Profile } from '@nokaru/shared';

import GymDayRoute from '@/app/gym/day';
import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setIdSource } from '@/data/ids';
import { setDbChangeSource } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { resetSyncRuntime } from '@/data/sync';
import { useGymChoice } from '@/state/gymChoice';
import { createGym, listGyms } from '@/features/gyms/data';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { nextSequenceNo, saveSession, type SessionDraftInput } from '../data';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { initDraft } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import { MoveSummary } from '../MoveSummary';
import { weekLabel } from '../plan';
import { READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { buildRepeatDraft } from '../repeat';
import { SETUP_SEEN_KEY } from '../setupSeen';
import type { SlotId } from '../library';
import type { WorkoutSet } from '../schema';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const UUID = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-12-02T18:00:00.000Z');
const PROFILE = { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile;
const WALK = UUID(90);

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 100,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});

function session(seq: number, sets: WorkoutSet[], over: Partial<SessionDraftInput> = {}): SessionDraftInput {
  const day = String(10 + seq).padStart(2, '0');
  return {
    clientId: UUID(seq),
    localDate: `2026-11-${day}`,
    startedAt: `2026-11-${day}T18:00:00.000Z`,
    endedAt: `2026-11-${day}T18:50:00.000Z`,
    sequenceNo: seq,
    sets,
    cardio: [{ kind: 'warmup', minutes: 5 }],
    gymId: null,
    ...over,
  };
}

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
  'gym/day': GymDayRoute,
  'history/session/[clientId]': SessionReviewRoute,
};

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const listIds = () =>
  (((screen.getByTestId('gym-day-list').children as El[])[0].children as El[]) ?? [])
    .filter((c) => typeof c === 'object')
    .map((c) => String(c.props.testID));

beforeEach(() => {
  setClock(() => NOW);
  let n = 1000;
  setIdSource(() => UUID(++n));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  setDims({ width: 360, height: 840, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useGymChoice.getState().clear();
  for (const k of [DRAFT_KEY, TRIP_KEY, SETUP_SEEN_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  // Session 2 is the one repeated: chest press (as the dumbbell bench) then leg press
  saveSession(db, session(1, [set('leg-press', 1, { weight: 110 })]));
  saveSession(db, session(2, [set('leg-press', 0, { warmup: true, weight: 60 }), set('leg-press', 1, { weight: 120 }), set('leg-press', 2, { weight: 125 }), set('chest-press', 1, { swapId: 'db-bench', weight: 30 })]));
  saveSession(db, session(3, [set('leg-press', 1, { weight: 130 })]));
  saveSession(db, session(4, [], { clientId: WALK, sequenceNo: 3, cardio: [{ kind: 'incline_walk', minutes: 20 }] }));
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  setDbChangeSource(null);
  Storage.removeItemSync(DRAFT_KEY);
  jest.restoreAllMocks();
});

async function openReview(clientId: string) {
  await renderRouter(routes, { initialUrl: `/history/session/${clientId}` });
  await screen.findByTestId('session-review-totals');
}

describe('the review’s Do this again', () => {
  it('a saved gym session offers it', async () => {
    await openReview(UUID(2));
    expect(screen.getByTestId('repeat-open')).toHaveTextContent(new RegExp(`${copy['repeat.button']}$`));
    expect(screen.getByTestId('repeat-open').props.accessibilityHint ?? screen.getByLabelText(copy['repeat.button'])).toBeTruthy();
  });

  it('an incline walk does not offer it', async () => {
    await openReview(WALK);
    expect(screen.getByTestId('session-review-totals')).toHaveTextContent(/Incline walk/);
    expect(screen.queryByTestId('repeat-open')).toBeNull();
  });

  it('a gym session with no done working set does not offer it (nothing to repeat)', async () => {
    saveSession(db, session(5, [set('leg-press', 0, { warmup: true, weight: 60 }), set('leg-press', 1, { done: false, reps: null }), set('chest-press', 1, { done: false, reps: null })], { clientId: UUID(50), sequenceNo: 3 }));
    await openReview(UUID(50));
    expect(screen.queryByTestId('repeat-open')).toBeNull();
    expect(screen.queryByTestId('repeat-blocked')).toBeNull();
  });

  it('not while another gym session is open: it says to finish or discard it first', async () => {
    saveDraft(initDraft(db));
    await openReview(UUID(2));
    expect(screen.queryByTestId('repeat-open')).toBeNull();
    expect(screen.getByTestId('repeat-blocked')).toHaveTextContent(copy['repeat.blocked']);
  });

  it('a tap opens the one-line choice; Cancel closes it and starts nothing', async () => {
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    expect(screen.getByTestId('repeat-fill-next')).toHaveTextContent(copy['repeat.fill.next']);
    expect(screen.getByTestId('repeat-fill-same')).toHaveTextContent(copy['repeat.fill.same']);
    expect(screen.getByText('Starting weights')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('repeat-cancel'));
    expect(screen.queryByTestId('repeat-fill-next')).toBeNull();
    expect(screen).toHavePathname(`/history/session/${UUID(2)}`);
    expect(loadDraft()).toBeNull();
  });

  it('Suggest next opens the gym day on the repeat: "Repeat of Nov 12", its order, and the plan unchanged', async () => {
    const before = nextSequenceNo(db);
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    await screen.findByTestId('gym-day');
    expect(screen).toHavePathname('/gym/day');
    expect(screen.getByTestId('gym-header')).toHaveTextContent('Repeat of Nov 12');
    const d = loadDraft()!;
    expect(d).toMatchObject({ repeatOf: UUID(2), sequenceNo: before - 1, suggested: true });
    expect(d.exercises['chest-press' as SlotId].exercise).toBe('db-bench');
    expect(d.exercises['leg-press' as SlotId].sets.filter((s) => !s.warmup)).toHaveLength(2);
    expect(nextSequenceNo(db)).toBe(before);
  });

  it('the plan lifts that session didn’t do are left out, no row at all; the header counts what’s in it (the PM, after QA 1 on #791)', async () => {
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    await screen.findByTestId('gym-day');
    for (const slot of ['seated-row', 'lat-pulldown', 'shoulder-press', 'seated-leg-curl']) {
      expect(screen.queryByTestId(`skipped-${slot}`)).toBeNull();
      expect(screen.queryByTestId(`row-${slot}`)).toBeNull();
    }
    expect(screen.getByTestId('gym-header-sub')).toHaveTextContent('2 lifts', { exact: false });
  });

  it('a session of added lifts only repeats as just those lifts: no plan rows, the header counts them (QA 1 on #791)', async () => {
    useAppConfig.setState({ liftLibrary: true });
    try {
      saveSession(db, session(5, [set('db-row', 1), set('db-row', 2)], { slots: [{ exerciseId: 'db-row', added: true, outcome: 'done', order: 1 }] }));
      const d = buildRepeatDraft(db, { clientId: UUID(5), fill: 'next' }, NOW)!;
      expect(d.added?.map((a) => a.id)).toEqual(['db-row']);
      saveDraft(d);
      await renderRouter(routes, { initialUrl: '/gym/day' });
      await screen.findByTestId('gym-day');
      expect(screen.queryAllByTestId(/^skipped-/)).toHaveLength(0);
      expect(screen.getByTestId('gym-header-sub')).toHaveTextContent('1 lift', { exact: false });
    } finally {
      useAppConfig.setState({ liftLibrary: false });
    }
  });

  it('Same as last time pre-fills that session’s weights', async () => {
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-same'));
    await screen.findByTestId('gym-day');
    const d = loadDraft()!;
    expect(d.repeat?.fill).toBe('same');
    expect(d.exercises['leg-press' as SlotId].weightText).toBe('125');
    expect(d.exercises['chest-press' as SlotId].weightText).toBe('30');
  });
});

describe('#1004: a bench swap at a gym whose rack isn\'t known to catch the bar', () => {
  // A gym with a barbell and a rack whose safeties are "Not sure" (stored as false)
  const gymNotSure = () =>
    createGym(db, {
      name: 'Downtown',
      preset: null,
      isDefault: true,
      equipment: { ...(JSON.parse(JSON.stringify(PRESETS['big-box'])) as Record<string, unknown>), barbell: {}, rack: { safeties: false } } as never,
    });
  const benchSession = () => saveSession(db, session(5, [set('chest-press', 1, { swapId: 'barbell-bench-press', weight: 95 })], { clientId: UUID(5) }));

  it.each([
    ['Yes', 'repeat-rack-yes', 'barbell-bench-press', true],
    ['No', 'repeat-rack-no', 'chest-press', false],
    ['Not sure', 'repeat-rack-notSure', 'chest-press', false],
  ])('the repeat offers the bench at the start; %s', async (_label, button, lift, marked) => {
    gymNotSure();
    benchSession();
    await openReview(UUID(5));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    expect(await screen.findByTestId('repeat-rack-body')).toHaveTextContent(/^Bench press \(barbell\) needs a rack whose safeties catch the bar\./);
    // The slot's own lift until a Yes (QA 2 on #1110)
    expect(loadDraft()!.exercises['chest-press' as SlotId].exercise).toBe('chest-press');
    await fireEvent.press(screen.getByTestId(button));
    await waitFor(() => expect(screen.queryByTestId('repeat-rack-body')).toBeNull());
    const d = loadDraft()!;
    expect(d.exercises['chest-press' as SlotId].exercise).toBe(lift);
    expect(d.rackAsk).toBeUndefined();
    expect((listGyms(db)[0]!.equipment as Record<string, { safeties?: boolean }>).rack?.safeties === true).toBe(marked);
  });
});

describe('the gates run as for a plan session', () => {
  it('no readiness answer yet: the gym day shows the check, and no repeat is built behind it', async () => {
    Storage.removeItemSync(READINESS_KEY);
    resetReadinessCache();
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    expect(await screen.findByTestId('ready-intro')).toBeOnTheScreen();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(loadDraft()).toBeNull();
  });

  it('the stop signs show the first time, as on a plan session', async () => {
    Storage.removeItemSync(STOP_SIGNS_SEEN_KEY);
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    await screen.findByTestId('gym-day');
    expect(screen.getByTestId('stop-signs-close')).toBeOnTheScreen();
  });

  it('a start-light result holds increases on the repeat too', async () => {
    setReadiness({ tier: 'caution', date: '2026-11-29', cleared: false, notes: { disease: false, joint: true } });
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-same'));
    await screen.findByTestId('gym-day');
    expect(loadDraft()?.holdIncrease).toBe(true);
  });
});

describe.each([
  ['1×', 1],
  ['2×', 2],
] as const)('the cover at %s', (_n, fontScale) => {
  beforeEach(() => setDims({ width: 360, height: 840, fontScale }));

  it("the fill choice's targets are at least 48 dp", async () => {
    await openReview(UUID(2));
    expect(flat(screen.getByTestId('repeat-open')).minHeight).toBeGreaterThanOrEqual(48);
    await fireEvent.press(screen.getByTestId('repeat-open'));
    for (const id of ['repeat-fill-next', 'repeat-fill-same', 'repeat-cancel']) {
      expect([id, Number(flat(screen.getByTestId(id)).minHeight)]).toEqual([id, expect.any(Number)]);
      expect(Number(flat(screen.getByTestId(id)).minHeight)).toBeGreaterThanOrEqual(48);
    }
  });

  it('Set 1 above the fold: the open lift follows the strip and the warm-up, as on a plan session', async () => {
    await openReview(UUID(2));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    await screen.findByTestId('gym-day');
    const ids = listIds();
    // Program order here (leg press before chest press), so the first lift is open right under them
    expect(ids.slice(0, 3)).toEqual(['gym-strip', 'warmup-card', 'machine-leg-press']);
    const header = screen.getByTestId('gym-header');
    expect(header.props.numberOfLines).toBe(2);
    // The date only up to 1.1× text; the spoken label keeps it at any size
    expect(header).toHaveTextContent(fontScale > 1.1 ? 'Repeat' : 'Repeat of Nov 12', { exact: true });
    expect(header.props.accessibilityLabel).toBe('Repeat of Nov 12');
  });
});

describe('a repeat\'s "+ set" (QA 1 on #582)', () => {
  it('a 1-set repeat in week 2 may add up to the plan week\'s sets, and the button names the 2nd set', async () => {
    // Session 4 (week 2) with one leg press set: its repeat keeps the plan week (week 2) and one required set
    saveSession(db, session(5, [set('leg-press', 1, { weight: 140 })], { sequenceNo: 4 }));
    await openReview(UUID(5));
    await fireEvent.press(screen.getByTestId('repeat-open'));
    await fireEvent.press(screen.getByTestId('repeat-fill-next'));
    await screen.findByTestId('gym-day');
    expect(loadDraft()!.exercises['leg-press'].sets.filter((x) => !x.warmup)).toHaveLength(1);
    // The room above the repeat's own count comes from slotSets' Math.max with the plan week's cap
    const add = screen.getByTestId('add-set-leg-press');
    // Named by the set it adds (the 2nd), not by the plan week (week 2's "3rd")
    expect(add).toHaveTextContent(copy['lift.optional2nd'], { exact: false });
    expect(screen.queryByText(copy['lift.optional3rd'], { exact: false })).toBeNull();
  });
});

describe("Move: Next stays the plan's, Resume names the repeat", () => {
  const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
  const move = () =>
    render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <MoveSummary db={db} onStart={jest.fn()} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

  it('while a repeat is open, "Next: Session 4" and Resume names the repeat', async () => {
    const next = fmt('move.next.card', { n: 4, w: weekLabel(4) });
    saveDraft(buildRepeatDraft(db, { clientId: UUID(2), fill: 'next' }, NOW)!);
    await move();
    expect(screen.getByTestId('move-next')).toHaveTextContent(next);
    expect(screen.getByTestId('move-start')).toHaveTextContent(copy['move.resume']);
  });

  it('after the repeat is saved, still "Next: Session 4", and Start', async () => {
    const next = fmt('move.next.card', { n: 4, w: weekLabel(4) });
    const d = buildRepeatDraft(db, { clientId: UUID(2), fill: 'next' }, NOW)!;
    const lp = d.exercises['leg-press' as SlotId];
    saveSession(db, {
      clientId: d.clientId,
      localDate: d.localDate,
      startedAt: d.startedAt,
      endedAt: new Date(NOW + 3_600_000).toISOString(),
      sequenceNo: d.sequenceNo,
      sets: [set('leg-press', 1, { weight: Number(lp.weightText) || 100 })],
      cardio: [],
    });
    Storage.removeItemSync(DRAFT_KEY);
    await move();
    expect(screen.getByTestId('move-next')).toHaveTextContent(next);
    expect(screen.getByTestId('move-start')).toHaveTextContent(copy['move.start']);
  });
});
