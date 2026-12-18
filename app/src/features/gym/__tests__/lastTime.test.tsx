/**
 * H2: "Last time" and the progression hint prefer the same gym (brief §3.2, §6.1, D8).
 * The last sets for this exercise at this gym when there are any; otherwise the last sets
 * at any gym, with "at {gym}" on the line. The weight prefill and the back-off's previous
 * top follow the same rule.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym, deleteGym } from '@/features/gyms/data';
import { gyms } from '@/features/gyms/schema';
import { eq } from 'drizzle-orm';
import type { GymRow } from '@/features/gyms/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { fmt } from '../copy';
import { lastWeights, saveSession } from '../data';
import { DRAFT_KEY } from '../draft';
import { GymDayScreen, hintFor } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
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

const gym = (name: string, isDefault = false): GymRow => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', isDefault });
};
const legPress = (weight: number, reps: number[]): WorkoutSet[] =>
  reps.map((r, i) => ({ exerciseId: 'leg-press', setIndex: i + 1, warmup: false, weight, unit: 'lb', reps: r, done: true }));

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
const lastLine = () => screen.getByTestId('last-leg-press');

describe('lastWeights at a gym', () => {
  it('progressionHint gets this exercise\'s last sets at this gym when there are any', async () => {
    const a = gym('Downtown', true);
    const b = gym('Hotel');
    train(a, legPress(100, [12, 12]));
    train(b, legPress(60, [10]));
    const at = lastWeights(db, { gym: a })['leg-press'];
    expect(at.here).toMatchObject({ weight: 100, reps: [12, 12], sequenceNo: 1 });
    expect(at.elsewhere).toBeNull();
    await openDay();
    expect(lastLine()).toHaveTextContent('Last time: 100 lb × 12/12');
    const hint = hintFor(at.here!);
    expect(hint.type).not.toBe('firstTime');
    await expand('leg-press');
    // The field started at the suggestion, so the line explains today's number from these sets.
    expect(hint.type).toBe('addWeight');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('105');
    expect(screen.getByTestId('hint-leg-press')).toHaveTextContent(fmt('lift.today.addWeight', { step: '5 lb', reps: 12 }));
  });

  it('otherwise it gets the last sets at any gym and the line reads "Last time: 90 lb × 12 at {gym}"', async () => {
    const a = gym('Downtown', true);
    const b = gym('Hotel');
    train(b, legPress(90, [12]));
    const at = lastWeights(db, { gym: a })['leg-press'];
    expect(at.here).toBeNull();
    expect(at.elsewhere).toMatchObject({ weight: 90, gymRef: b.clientId });
    await openDay();
    expect(lastLine()).toHaveTextContent('Last time: 90 lb × 12 at Hotel');
  });

  it('history at a removed gym reads "at a gym you removed"', async () => {
    gym('Downtown', true);
    const old = gym('Old place');
    train(old, legPress(90, [12]));
    deleteGym(db, old.clientId);
    await openDay();
    expect(lastLine()).toHaveTextContent('Last time: 90 lb × 12 at a gym you removed');
  });

  it('history from the null gym shows plain "Last time" with no suffix', async () => {
    train(null, legPress(80, [11]));
    gym('Downtown', true);
    await openDay();
    expect(lastLine()).toHaveTextContent(/^Last time: 80 lb × 11$/);
  });

  it('a first time at an exercise shows the first-time line by load', async () => {
    gym('Downtown', true);
    await openDay();
    expect(screen.queryByTestId('last-leg-press')).toBeNull();
    // Only the open card says it (gym density A), under its plan line; each card says it when opened.
    expect(screen.getAllByText('Pick a weight you could lift about 15 times').length).toBe(1);
    await expand('shoulder-press');
    expect(screen.getAllByText('Pick a weight you could lift about 15 times').length).toBe(1);
  });

  it('the weight prefill follows the same here-then-elsewhere rule', async () => {
    const a = gym('Downtown', true);
    const b = gym('Hotel');
    train(a, legPress(100, [12]));
    train(b, legPress(60, [12]));
    train(b, [{ exerciseId: 'chest-press', setIndex: 1, warmup: false, weight: 45, unit: 'lb', reps: 10, done: true }]);
    await openDay();
    // Here: Downtown's 100 (12 on every set, so the suggestion 105), not Hotel's newer 60.
    // Elsewhere: Hotel's chest press (10 reps: the same weight).
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('105');
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('45');
  });

  it('previousTop for back-off comes from the same gym as the last sets', () => {
    const a = gym('Downtown');
    const b = gym('Hotel');
    const c = gym('Studio');
    train(a, legPress(200, [12]));
    train(b, legPress(100, [12]));
    train(a, legPress(150, [8]));
    expect(lastWeights(db, { gym: a })['leg-press'].here).toMatchObject({ weight: 150, previousTop: { weight: 200, unit: 'lb' } });
    expect(lastWeights(db, { gym: b })['leg-press'].here).toMatchObject({ weight: 100, previousTop: null });
    // At a gym with no history: the latest anywhere (Downtown), and Downtown's top before it.
    expect(lastWeights(db, { gym: c })['leg-press'].elsewhere).toMatchObject({
      weight: 150,
      gymRef: a.clientId,
      previousTop: { weight: 200, unit: 'lb' },
    });
  });

  it('history keyed by documentId counts as here, at a live gym and at one removed mid-session (review)', async () => {
    const a = gym('Downtown', true);
    db.update(gyms).set({ documentId: 'doc-downtown' }).where(eq(gyms.clientId, a.clientId)).run();
    // A synced session names the gym by its documentId.
    train({ ...a, clientId: 'doc-downtown' }, legPress(100, [12]));
    const view = await openDay();
    expect(lastLine()).toHaveTextContent(/^Last time: 100 lb × 12$/);
    await view.unmount();
    // The gym is removed while the session is open: its own history still reads as here.
    deleteGym(db, a.clientId);
    await openDay();
    expect(lastLine()).toHaveTextContent(/^Last time: 100 lb × 12$/);
  });
});

describe('QA: the weight pre-fill, the hint and "Last time" agree (same gym first, then the newest anywhere)', () => {
  /**
   * The line the screen should show for last sets of `weight` lb × `reps`, built independently of
   * the screen's source: an increase the field started at explains today's number, anything else
   * keeps the "Next time" hint.
   */
  const hintText = (weight: number, reps: number[]) => {
    const h = hintFor({ weight, unit: 'lb', reps, sequenceNo: 1, sets: legPress(weight, reps), previousTop: null });
    if (h.type === 'addWeight') return fmt('lift.today.addWeight', { step: `${h.nextWeight - weight} lb`, reps: 12 });
    return fmt(h.copyKey, {
      nextWeight: 'nextWeight' in h ? `${h.nextWeight} ${h.unit}` : '',
      prevWeight: 'nextWeight' in h ? `${h.nextWeight} ${h.unit}` : '',
      reps: 'targetReps' in h ? h.targetReps : 12,
    });
  };
  const shown = () => ({
    weight: screen.getByTestId('weight-leg-press').props.value as string,
    last: String(lastLine().props.children),
    hint: String(screen.getByTestId('hint-leg-press').props.children),
  });
  /**
   * A at 100 × 15 (older: an increase, so the line explains today's 105), B "Hotel" at 60 × 10
   * (newer: same weight, so the "Next time" hint): the two gyms disagree on purpose.
   */
  function twoGyms(defaultIs: 'a' | 'c') {
    const a = gym('Downtown', defaultIs === 'a');
    const b = gym('Hotel');
    const c = gym('Riverside', defaultIs === 'c');
    train(a, legPress(100, [15]));
    train(b, legPress(60, [10]));
    expect(hintText(100, [15])).not.toBe(hintText(60, [10]));
    return { a, b, c };
  }

  it("at gym A, all three show A's last sets, not the newer ones from B", async () => {
    twoGyms('a');
    await openDay();
    // The pre-fill is the suggestion (+5 lb), and the line says why today's number is 105.
    expect(shown()).toEqual({ weight: '105', last: 'Last time: 100 lb × 15', hint: hintText(100, [15]) });
    expect(hintText(100, [15])).toBe('Up 5 lb from last time: 12 on every set');
    // Not 12 on every set: the same weight, and the "Next time" hint as before.
    expect(hintText(60, [10])).toBe('Next time: same weight, aim for 12 on every set');
  });

  it('at a new gym C, all three show the newest anywhere, labelled with its gym', async () => {
    twoGyms('c');
    await openDay();
    expect(shown()).toEqual({ weight: '60', last: 'Last time: 60 lb × 10 at Hotel', hint: hintText(60, [10]) });
  });

  it('changing the session gym from A to C before a set moves the untouched pre-fill with "Last time" and the hint', async () => {
    const { c } = twoGyms('a');
    await openDay();
    expect(shown().weight).toBe('105');
    await fireEvent.press(screen.getByTestId('gym-chip'));
    await fireEvent.press(screen.getByTestId(`gym-pick-${c.clientId}`));
    await fireEvent.press(screen.getByTestId('gym-usefor-session'));
    expect(shown()).toEqual({ weight: '60', last: 'Last time: 60 lb × 10 at Hotel', hint: hintText(60, [10]) });
  });

  it('a weight the user typed is kept across a gym change', async () => {
    const { c } = twoGyms('a');
    await openDay();
    await expand('leg-press');
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '110');
    await fireEvent.press(screen.getByTestId('gym-chip'));
    await fireEvent.press(screen.getByTestId(`gym-pick-${c.clientId}`));
    await fireEvent.press(screen.getByTestId('gym-usefor-session'));
    expect(shown().weight).toBe('110');
    expect(shown().last).toBe('Last time: 60 lb × 10 at Hotel');
  });
});
