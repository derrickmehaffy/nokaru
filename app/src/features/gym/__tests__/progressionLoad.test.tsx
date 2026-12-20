/**
 * Progression by load (shared #75), app side: the hint gets the exercise's load, "last top" is
 * the hardest completed set (least help when assisted), and the lift card's warm-up note drops
 * "about half weight" for bodyweight, band and assisted picks.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { exerciseLoad } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import type { GymRow } from '@/features/gyms/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { lastWeights, saveSession } from '../data';
import { DRAFT_KEY } from '../draft';
import { GymDayScreen, hintCopyKey, hintFor, lastLine } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SetName } from '../SetRowParts';
import type { WorkoutSet } from '../schema';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const UUID = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

let db: Db;
let seq: number;
let clockMs: number;

beforeEach(() => {
  clockMs = Date.parse('2026-11-29T12:00:00.000Z');
  setClock(() => clockMs);
  db = createDb('memory');
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  seq = 0;
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  setClock(null);
  Storage.removeItemSync(DRAFT_KEY);
});

const set = (exerciseId: string, swapId: string | null, weight: number, reps: number, i: number): WorkoutSet => ({
  exerciseId,
  ...(swapId ? { swapId } : {}),
  setIndex: i,
  warmup: false,
  weight,
  unit: 'lb',
  reps,
  done: true,
});
const last = (sets: WorkoutSet[]) => ({ weight: sets[0].weight, unit: 'lb' as const, reps: sets.map((s) => s.reps), sequenceNo: 1, sets, previousTop: null });

function train(at: GymRow | null, sets: WorkoutSet[]) {
  const n = ++seq;
  const day = `2026-11-${String(n).padStart(2, '0')}T18:00:00.000Z`;
  saveSession(db, { clientId: UUID(n), localDate: day.slice(0, 10), startedAt: day, endedAt: day, sequenceNo: n, sets, cardio: [], gymId: at?.clientId ?? null });
}
async function openDay() {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('the library loads the app relies on', () => {
  it('box squat is bodyweight, band row is band, assisted pull-up is assisted, leg press is external', () => {
    expect(exerciseLoad('box-squat-bw')).toBe('bodyweight');
    expect(exerciseLoad('band-row')).toBe('band');
    expect(exerciseLoad('assisted-pullup')).toBe('assisted');
    expect(exerciseLoad('leg-press')).toBe('external');
  });
});

describe('hintFor passes the variant\'s load', () => {
  it('external (and no variant id): unchanged, adds weight after 12 on every set', () => {
    const sets = [set('leg-press', null, 90, 12, 1), set('leg-press', null, 90, 12, 2)];
    expect(hintFor(last(sets), 'leg-press')).toMatchObject({ type: 'addWeight', nextWeight: 95, copyKey: 'hint.addWeight' });
    expect(hintFor(last(sets))).toMatchObject({ type: 'addWeight', nextWeight: 95 });
  });

  it('assisted: 12 on every set takes one step of help off, never adds help', () => {
    const sets = [set('lat-pulldown', 'assisted-pullup', 40, 12, 1), set('lat-pulldown', 'assisted-pullup', 50, 12, 2)];
    // The top is the least help (40), not the heaviest stack (50).
    expect(hintFor(last(sets), 'assisted-pullup')).toMatchObject({ type: 'reduceAssist', nextWeight: 35, copyKey: 'hint.reduceAssist' });
  });

  it('QA #76: 5 lb of help × 12/12 → "try it with no help", never "0 lb of help"', async () => {
    const sets = [set('lat-pulldown', 'assisted-pullup', 5, 12, 1), set('lat-pulldown', 'assisted-pullup', 5, 12, 2)];
    const hint = hintFor(last(sets), 'assisted-pullup');
    expect(hint).toMatchObject({ type: 'unassisted', copyKey: 'hint.unassisted' });
    expect(fmt(hintCopyKey(hint, 'assisted-pullup'))).toBe('Next time: try it with no help');
    expect(fmt(hintCopyKey(hint, 'assisted-pullup'), { nextWeight: '0 lb' })).not.toMatch(/0 lb of help/);
  });

  it('assisted with no help left: try it unassisted', () => {
    const sets = [set('lat-pulldown', 'assisted-pullup', 0, 12, 1)];
    expect(hintFor(last(sets), 'assisted-pullup')).toMatchObject({ type: 'unassisted', copyKey: 'hint.unassisted' });
  });

  it('bodyweight: never a weight; under 12 aims for 12, then a harder version', () => {
    const under = [set('leg-press', 'box-squat-bw', 0, 10, 1)];
    const all12 = [set('leg-press', 'box-squat-bw', 0, 12, 1), set('leg-press', 'box-squat-bw', 0, 12, 2)];
    expect(hintFor(last(under), 'box-squat-bw')).toEqual({ type: 'repsTo12', targetReps: 12, copyKey: 'hint.repsTo12' });
    expect(hintFor(last(all12), 'box-squat-bw')).toEqual({ type: 'harder', copyKey: 'hint.harder' });
  });

  it('band: never a weight either', () => {
    const all12 = [set('seated-row', 'band-row', 0, 12, 1)];
    const hint = hintFor(last(all12), 'band-row');
    expect(hint).toEqual({ type: 'harder', copyKey: 'hint.harder' });
    expect('nextWeight' in hint).toBe(false);
  });

  it('the copy deck wording ("By load") fills', () => {
    expect(fmt('hint.reduceAssist', { nextWeight: '35 lb' })).toBe('Next time: 35 lb of help');
    expect(copy['hint.unassisted']).toBe('Next time: try it with no help');
    expect(fmt('hint.repsTo12', { reps: 12 })).toBe('Next time: aim for 12 on every set');
    expect(copy['hint.harder']).toBe('Next time: make it a little harder');
    expect(fmt('hint.backOff.assist', { prevWeight: '50 lb' })).toBe('Next time: back to 50 lb of help. Build up again from there.');
  });
});

describe('hintCopyKey: assisted says help, harder is per exercise', () => {
  it('assisted, some sets under 12: "same help", or "no help again" at 0 (never "stay at 60 lb")', () => {
    const at60 = [set('lat-pulldown', 'assisted-pullup', 60, 10, 1)];
    const at0 = [set('lat-pulldown', 'assisted-pullup', 0, 9, 1)];
    const h60 = hintFor(last(at60), 'assisted-pullup');
    const h0 = hintFor(last(at0), 'assisted-pullup');
    expect(h60.copyKey).toBe('hint.holdWeight');
    expect(hintCopyKey(h60, 'assisted-pullup')).toBe('hint.holdWeight.assist');
    expect(hintCopyKey(h0, 'assisted-pullup')).toBe('hint.holdWeight.assistZero');
    expect(fmt('hint.holdWeight.assist', { reps: 12 })).toBe('Next time: same help, aim for 12 on every set');
    expect(fmt('hint.holdWeight.assistZero', { reps: 12 })).toBe('Next time: no help again, aim for 12 on every set');
  });

  it('assisted back-off after help was cut: "back to {prevWeight} of help"', () => {
    const sets = [set('lat-pulldown', 'assisted-pullup', 30, 6, 1)];
    const h = hintFor({ ...last(sets), previousTop: { weight: 40, unit: 'lb' } }, 'assisted-pullup');
    expect(h).toMatchObject({ type: 'backOff', nextWeight: 40, copyKey: 'hint.backOff' });
    expect(hintCopyKey(h, 'assisted-pullup')).toBe('hint.backOff.assist');
  });

  it('external hold and back-off keep their keys', () => {
    const h = hintFor(last([set('leg-press', null, 90, 10, 1)]), 'leg-press');
    expect(hintCopyKey(h, 'leg-press')).toBe('hint.holdWeight');
  });

  it('harder uses the exercise\'s own step, else the generic line', () => {
    const h = { type: 'harder', copyKey: 'hint.harder' } as const;
    expect(hintCopyKey(h, 'glute-bridge')).toBe('harder.glute-bridge');
    expect(copy['harder.band-row']).toBe('Next time: a stronger band, or sit further back');
    expect(hintCopyKey(h, 'some-future-move')).toBe('hint.harder');
  });

  it('every bodyweight and band move in the library has its own harder line', () => {
    for (const id of ['box-squat-bw', 'incline-pushup', 'glute-bridge', 'band-row', 'band-pulldown', 'band-overhead-press']) {
      expect(['bodyweight', 'band']).toContain(exerciseLoad(id));
      expect(`harder.${id}` in copy).toBe(true);
    }
  });
});

describe('"Last time" by load (QA #76)', () => {
  it('external: a weight; bodyweight and band: reps only; assisted: help', () => {
    expect(lastLine(last([set('leg-press', null, 90, 12, 1), set('leg-press', null, 90, 10, 2)]), 'leg-press', null)).toBe('Last time: 90 lb × 12/10');
    expect(lastLine(last([set('leg-press', 'box-squat-bw', 0, 12, 1)]), 'box-squat-bw', null)).toBe('Last time: 12 reps');
    expect(lastLine(last([set('seated-row', 'band-row', 0, 12, 1), set('seated-row', 'band-row', 0, 11, 2)]), 'band-row', 'Hotel')).toBe('Last time: 12/11 reps at Hotel');
    expect(lastLine(last([set('lat-pulldown', 'assisted-pullup', 40, 10, 1)]), 'assisted-pullup', null)).toBe('Last time: 40 lb of help × 10');
    expect(lastLine(last([set('lat-pulldown', 'assisted-pullup', 0, 8, 1)]), 'assisted-pullup', null)).toBe('Last time: no help × 8');
  });
});

describe('last top weight follows the load', () => {
  it('assisted: the prefill and last top are the least help; external: the heaviest', () => {
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    train(g, [set('lat-pulldown', 'assisted-pullup', 50, 10, 1), set('lat-pulldown', 'assisted-pullup', 40, 8, 2), set('leg-press', null, 90, 12, 1), set('leg-press', null, 100, 10, 2)]);
    const w = lastWeights(db);
    expect(w['assisted-pullup']).toMatchObject({ weight: 40 });
    expect(w['leg-press']).toMatchObject({ weight: 100 });
  });
});

describe('the lift card at a bodyweight-and-bands gym', () => {
  it('drops "about half weight" for bodyweight and band picks, and the hint never names a weight', async () => {
    const g = createGym(db, { name: 'Home', preset: 'bodyweight-bands', isDefault: true });
    train(g, [set('seated-row', 'band-row', 0, 12, 1), set('seated-row', 'band-row', 0, 12, 2)]);
    await openDay();
    await expand('seated-row');
    // How to set up starts closed (task COVER): the note is in it.
    await fireEvent.press(screen.getByTestId('howto-seated-row'));
    expect(screen.getByTestId('warmup-note-seated-row')).toHaveTextContent(copy['lift.warmup.easy']);
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('howto-leg-press'));
    expect(screen.getByTestId('warmup-note-leg-press')).toHaveTextContent(copy['lift.warmup.easy']);
    await expand('seated-row');
    expect(screen.getByTestId('hint-seated-row')).toHaveTextContent('Next time: a stronger band, or sit further back');
    // The cards never say it; the warm-up card's own line gets the same rule in PR 9 (#73),
    // which already names the session's picks there.
    expect(screen.queryByText(copy['lift.warmup'])).toBeNull();
  });

  it('a big-box gym keeps "about half weight" on the machines', async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    await openDay();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('howto-leg-press'));
    expect(screen.getByTestId('warmup-note-leg-press')).toHaveTextContent(copy['lift.warmup']);
  });
});

describe("an assisted lift's per-set weight (QA 1 on #509)", () => {
  it('reads as help on the row and when spoken, as the lift\'s own lines say it', async () => {
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    train(g, [set('lat-pulldown', 'assisted-pullup', 40, 10, 1), set('lat-pulldown', 'assisted-pullup', 40, 10, 2)]);
    await openDay();
    await expand('lat-pulldown');
    const value = screen.getAllByTestId(/^row-weight-value-lat-pulldown-/)[0];
    expect(value).toHaveTextContent('40 lb of help');
    const target = screen.getAllByTestId(/^row-weight-lat-pulldown-\d+$/)[0];
    expect(target.props.accessibilityLabel).toBe('Set 1, 40 pounds of help, change weight');
  });

  it('no help at all reads "No help"; a loaded lift keeps its plain weight', async () => {
    const row = (assisted: boolean, weight: number) =>
      render(
        <ThemeProvider>
          <SetName exId="x" rowIndex={1} n={1} setName="Set 1" shownName="Set 1" optionalLabel={null} weight={weight} unit="lb" stacked={false} assisted={assisted} onPress={() => undefined} />
        </ThemeProvider>,
      );
    await row(true, 0);
    expect(screen.getByTestId('row-weight-value-x-1')).toHaveTextContent('No help');
    expect(screen.getByTestId('row-weight-x-1').props.accessibilityLabel).toBe('Set 1, no help, change weight');
    await screen.unmount();
    await row(false, 40);
    expect(screen.getByTestId('row-weight-value-x-1')).toHaveTextContent(/^40 lb$/);
    expect(screen.getByTestId('row-weight-x-1').props.accessibilityLabel).toBe('Set 1, 40 pounds, change weight');
  });
});
