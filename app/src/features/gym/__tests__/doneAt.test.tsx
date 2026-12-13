/**
 * When a logged set was done (`doneAt`) and when a timed cardio block started (`startedAt`), for
 * per-set heart rate from Health Connect later (adhoc-workouts spec §6, biometrics). The draft keeps
 * epoch ms from the app clock; toSessionInput sends ISO with the device's UTC offset.
 *
 * The process zone can't change inside Jest, so the zone checks read the zone the run was started
 * in: run this file under TZ=UTC, TZ=America/Los_Angeles and TZ=Pacific/Auckland. isoWithOffset is
 * also pinned per offset directly.
 */
import { eq } from 'drizzle-orm';
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IsoDateTime, SLOTS } from '@nokaru/shared';

import { isoWithOffset, setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { useGymChoice } from '@/state/gymChoice';
import { useNetwork } from '@/state/network';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import {
  cardioDone,
  createDraft,
  DRAFT_KEY,
  loadDraft,
  saveDraft,
  toggleSetDone,
  toSessionInput,
  type DraftSet,
  type GymDraft,
} from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { personalBests } from '../personalBest';
import { buildReview } from '../review';
import { nextTimeLines } from '../reviewNextTime';
import { liftSeries } from '@/features/progress/lifts';
import { TRIP_KEY } from '../gymToday';
import { workoutSessions } from '../schema';
import type { SlotId } from '../library';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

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

/** 2026-12-02 18:04:11 UTC: winter in Los Angeles (-08:00), summer in Auckland (+13:00). */
const T = Date.parse('2026-12-02T18:04:11.000Z');
const UUID = '00000000-0000-4000-8000-0000000000d1';
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/;

/** The offset the run's zone has at T, as the ISO suffix. */
const zoneSuffix = (ms: number) => {
  const off = -new Date(ms).getTimezoneOffset();
  const abs = Math.abs(off);
  return `${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
};

let clockMs: number;
let db: Db;
beforeEach(() => {
  clockMs = T;
  setClock(() => clockMs);
  db = createDb('memory');
});
afterEach(() => {
  setClock(null);
  Storage.removeItemSync(DRAFT_KEY);
});

const draft = (): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-12-02', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
const withSets = (d: GymDraft, slot: SlotId, sets: DraftSet[]): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets } },
});

describe('isoWithOffset', () => {
  it.each([
    [0, '2026-12-02T18:04:11.000+00:00'],
    [-480, '2026-12-02T10:04:11.000-08:00'],
    [780, '2026-12-03T07:04:11.000+13:00'],
    [345, '2026-12-02T23:49:11.000+05:45'],
    [-210, '2026-12-02T14:34:11.000-03:30'],
  ])('offset %i min reads %s, the same instant', (off, want) => {
    const iso = isoWithOffset(T, off);
    expect(iso).toBe(want);
    expect(Date.parse(iso)).toBe(T);
    expect(IsoDateTime.safeParse(iso).success).toBe(true);
  });

  it("defaults to the run's zone at that instant", () => {
    const iso = isoWithOffset(T);
    expect(iso).toMatch(ISO_OFFSET);
    expect(iso.endsWith(zoneSuffix(T))).toBe(true);
    expect(Date.parse(iso)).toBe(T);
  });

  it('names the expected offset for the zones CI and the brief run under', () => {
    const want: Record<string, string> = { UTC: '+00:00', 'America/Los_Angeles': '-08:00', 'Pacific/Auckland': '+13:00', 'America/New_York': '-05:00' };
    const tz = process.env.TZ;
    if (tz && want[tz]) expect(isoWithOffset(T).slice(-6)).toBe(want[tz]);
  });
});

describe('toggleSetDone', () => {
  const sets: DraftSet[] = [
    { setIndex: 0, warmup: true, reps: 10, done: false },
    { setIndex: 1, warmup: false, reps: 10, done: false },
  ];

  it('ticking records the time, unticking drops it, re-ticking records the new time', () => {
    const ticked = toggleSetDone(sets, 1, T);
    expect(ticked[1]).toEqual({ setIndex: 1, warmup: false, reps: 10, done: true, doneAt: T });
    expect(ticked[0]).toBe(sets[0]);
    const unticked = toggleSetDone(ticked, 1, T + 5_000);
    expect(unticked[1]).toEqual({ setIndex: 1, warmup: false, reps: 10, done: false });
    expect('doneAt' in unticked[1]).toBe(false);
    expect(toggleSetDone(unticked, 1, T + 9_000)[1].doneAt).toBe(T + 9_000);
  });

  it("a warm-up set's tick records it the same way", () => {
    expect(toggleSetDone(sets, 0, T)[0]).toEqual({ setIndex: 0, warmup: true, reps: 10, done: true, doneAt: T });
  });
});

describe('the draft keeps doneAt', () => {
  it('round-trips through the kv store', () => {
    const d = draft();
    const ticked = withSets(d, 'chest-press', toggleSetDone(d.exercises['chest-press'].sets, 0, T));
    saveDraft(ticked);
    const loaded = loadDraft()!;
    expect(loaded.exercises['chest-press'].sets[0].doneAt).toBe(T);
    expect(loaded).toEqual(ticked);
  });

  it('a timed cardio block keeps its start once done; one ticked without the timer has none', () => {
    const running = { endAt: T + 300_000, startedAt: T, doneMinutes: null };
    expect(cardioDone(running, 4)).toEqual({ endAt: null, startedAt: T, doneMinutes: 4 });
    expect(cardioDone({ endAt: null, startedAt: null, doneMinutes: null }, 5)).toEqual({ endAt: null, startedAt: null, doneMinutes: 5 });
  });
});

describe('toSessionInput', () => {
  it('sends doneAt on done sets as ISO with the offset, and omits it where absent', () => {
    const d = draft();
    const sets = d.exercises['chest-press'].sets;
    const ticked = withSets(d, 'chest-press', toggleSetDone(sets, 1, T));
    const out = toSessionInput(ticked, T + 60_000).sets.filter((s) => s.exerciseId === 'chest-press');
    const done = out.find((s) => s.done)!;
    expect(done.doneAt).toMatch(ISO_OFFSET);
    expect(done.doneAt!.endsWith(zoneSuffix(T))).toBe(true);
    expect(Date.parse(done.doneAt!)).toBe(T);
    expect(IsoDateTime.safeParse(done.doneAt).success).toBe(true);
    for (const s of out.filter((x) => !x.done)) {
      expect('doneAt' in s).toBe(false);
    }
  });

  it('an old draft with no doneAt anywhere sends none (never null) and saves fine', () => {
    const d = draft();
    // As drafts from before doneAt: a done set without it.
    const old = withSets(d, 'chest-press', d.exercises['chest-press'].sets.map((s) => ({ ...s, done: true })));
    saveDraft(old);
    const input = toSessionInput(loadDraft()!, T + 60_000);
    expect(input.sets.every((s) => !('doneAt' in s))).toBe(true);
    expect(input.cardio.every((c) => !('startedAt' in c))).toBe(true);
    const row = saveSession(db, input);
    expect(row.sets.filter((s) => s.done).length).toBeGreaterThan(0);
  });

  it("cardio sends startedAt when its timer ran, none when ticked without it", () => {
    const d: GymDraft = {
      ...draft(),
      warmup: cardioDone({ endAt: T + 300_000, startedAt: T - 300_000, doneMinutes: null }, 5),
      finisher: cardioDone({ endAt: null, startedAt: null, doneMinutes: null }, 10),
    };
    const [warmup, finisher] = toSessionInput(d, T + 60_000).cardio;
    expect(warmup.kind).toBe('warmup');
    expect(warmup.startedAt).toMatch(ISO_OFFSET);
    expect(Date.parse(warmup.startedAt!)).toBe(T - 300_000);
    expect(warmup.startedAt!.endsWith(zoneSuffix(T - 300_000))).toBe(true);
    expect(finisher).toEqual({ kind: 'finisher', minutes: 10 });
  });

  it('the outbox payload and the local row keep doneAt and cardio startedAt after validation', () => {
    const d = draft();
    const ticked: GymDraft = {
      ...withSets(d, 'chest-press', toggleSetDone(d.exercises['chest-press'].sets, 1, T)),
      warmup: cardioDone({ endAt: T, startedAt: T - 300_000, doneMinutes: null }, 5),
    };
    const input = toSessionInput(ticked, T + 60_000);
    saveSession(db, input);
    const [op] = db.select().from(outbox).where(eq(outbox.entity, 'workout_sessions')).all();
    const payload = op.payload as { sets: { done: boolean; doneAt?: string }[]; cardio: { startedAt?: string }[] };
    expect(payload.sets.find((s) => s.done)!.doneAt).toBe(isoWithOffset(T));
    expect(payload.cardio[0].startedAt).toBe(isoWithOffset(T - 300_000));
    // Unticked sets carry no key, not null.
    expect(payload.sets.filter((s) => !s.done).every((s) => !('doneAt' in s))).toBe(true);
    const [row] = db.select().from(workoutSessions).where(eq(workoutSessions.clientId, UUID)).all();
    expect(row.sets.find((s) => s.done)!.doneAt).toBe(isoWithOffset(T));
    expect(row.sets.filter((s) => !s.done).every((s) => !('doneAt' in s))).toBe(true);
    expect(row.cardio[0].startedAt).toBe(isoWithOffset(T - 300_000));
  });
});

describe('readers ignore the new keys', () => {
  it('the review, PBs, next-time hint and lift chart read the same with or without doneAt / startedAt', () => {
    const d = draft();
    const ticked: GymDraft = {
      ...withSets(d, 'chest-press', toggleSetDone(toggleSetDone(d.exercises['chest-press'].sets, 0, T), 1, T + 60_000)),
      warmup: cardioDone({ endAt: T, startedAt: T - 300_000, doneMinutes: null }, 5),
    };
    const input = toSessionInput(ticked, T + 600_000);
    expect(input.sets.some((s) => s.doneAt)).toBe(true);
    const bare = {
      ...input,
      sets: input.sets.map(({ doneAt: _d, ...s }) => s),
      cardio: input.cardio.map(({ startedAt: _s, ...c }) => c),
    };
    const row = (i: typeof input) => ({ ...i, endedAt: i.endedAt, sets: i.sets, cardio: i.cardio.map((c) => ({ inclinePct: null, speed: null, ...c })) });
    const prev = { ...row(bare), clientId: '00000000-0000-4000-8000-0000000000d0', sequenceNo: 3, startedAt: '2026-11-30T18:00:00.000Z' };
    expect(buildReview(row(input))).toEqual(buildReview(row(bare)));
    expect(personalBests([prev, row(input)])).toEqual(personalBests([prev, row(bare)]));
    expect(nextTimeLines(row(input), [prev])).toEqual(nextTimeLines(row(bare), [prev]));
    expect(liftSeries([prev, row(input)], 'lb')).toEqual(liftSeries([prev, row(bare)], 'lb'));
  });
});

describe('the gym day records it', () => {
  const T0 = T;
  const ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  let ids: number;

  beforeEach(() => {
    ids = 0;
    setIdSource(() => ID(++ids));
    resetSyncRuntime();
    useSession.setState({ role: 'Member', expired: false });
    useNetwork.getState().setOnline(true);
    for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
    useGymChoice.getState().clear();
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
    resetReadinessCache();
    setReadiness({ tier: 'start', date: '2026-12-02', cleared: false, notes: { disease: false, joint: false } });
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });
  afterEach(() => {
    setIdSource(null);
    useNetwork.getState().setOnline(null);
    jest.restoreAllMocks();
  });

  async function open() {
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <GymDayScreen db={db} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    const row = screen.queryByTestId('row-chest-press');
    if (row) await fireEvent.press(row);
  }
  // Chest press's Set 1: opened first (Start now), chest press is the first lift and its warm-up is row 0 (warm-up ramp).
  const set0 = () => loadDraft()!.exercises['chest-press'].sets[1];

  it('a tick takes the app clock; editing reps keeps it; untick clears it; a re-tick takes the new time', async () => {
    await open();
    clockMs = T0 + 30_000;
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    expect(set0()).toMatchObject({ done: true, doneAt: T0 + 30_000 });

    clockMs = T0 + 45_000;
    const repsBefore = set0().reps;
    await fireEvent.press(screen.getAllByLabelText(/More reps$/)[0]);
    expect(set0().reps).toBe(repsBefore + 1);
    expect(set0().doneAt).toBe(T0 + 30_000);

    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    expect(set0().done).toBe(false);
    expect(set0().doneAt).toBeUndefined();

    clockMs = T0 + 90_000;
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    expect(set0()).toMatchObject({ done: true, doneAt: T0 + 90_000 });
  });
});
