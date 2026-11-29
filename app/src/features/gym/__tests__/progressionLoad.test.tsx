/**
 * Progression by load (shared #75), app side: the hint gets the exercise's load, "last top" is
 * the hardest completed set (least help when assisted), and the lift card's warm-up note drops
 * "about half weight" for bodyweight, band and assisted picks.
 */
import { render, screen } from '@testing-library/react-native';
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
import { GymDayScreen, hintFor } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { WorkoutSet } from '../schema';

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

  it('the four new copy keys read calmly and fill', () => {
    expect(fmt('hint.reduceAssist', { nextWeight: '35 lb' })).toBe('Next time: try one step less help (35 lb)');
    expect(copy['hint.unassisted']).toBe('Next time: try it with no help');
    expect(copy['hint.repsTo12']).toBe('Next time: aim for 12 on every set');
    expect(copy['hint.harder']).toBe('Next time: try a harder version');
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
    expect(screen.getByTestId('warmup-note-seated-row')).toHaveTextContent(copy['lift.warmup.easy']);
    expect(screen.getByTestId('warmup-note-leg-press')).toHaveTextContent(copy['lift.warmup.easy']);
    expect(screen.getByTestId('hint-seated-row')).toHaveTextContent('Next time: try a harder version');
    // The cards never say it; the warm-up card's own line gets the same rule in PR 9 (#73),
    // which already names the session's picks there.
    expect(screen.queryByText(copy['lift.warmup'])).toBeNull();
  });

  it('a big-box gym keeps "about half weight" on the machines', async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    await openDay();
    expect(screen.getByTestId('warmup-note-leg-press')).toHaveTextContent(copy['lift.warmup']);
  });
});
