/**
 * The lift chart (Progress): per exercise, the top working set's weight each session, from local
 * sessions only. Loaded moves only; a swap is its own exercise; weights as entered, converted to
 * the profile's unit for the chart only when an exercise's sessions mix lb and kg, and it says so.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { saveSession } from '@/features/gym/data';
import type { WorkoutSet } from '@/features/gym/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { LiftChart } from '../LiftChart';
import { liftChartHeight, liftGeometry, liftSeries } from '../lifts';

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
let n = 0;
const row = (localDate: string, sets: WorkoutSet[]) => ({ localDate, sequenceNo: ++n, startedAt: `${localDate}T18:00:00.000Z`, sets });

beforeEach(() => {
  n = 0;
});

describe('liftSeries', () => {
  it('the top done working set per session, oldest first; warm-ups and undone sets never count', () => {
    const [leg] = liftSeries(
      [
        row('2026-11-02', [set('leg-press', 0, { warmup: true, weight: 200 }), set('leg-press', 1, { weight: 90 }), set('leg-press', 2, { weight: 100, done: false, reps: null })]),
        row('2026-11-05', [set('leg-press', 1, { weight: 95 }), set('leg-press', 2, { weight: 100 })]),
      ],
      'lb',
    );
    expect(leg.exerciseId).toBe('leg-press');
    expect(leg.points.map((p) => [p.localDate, p.value])).toEqual([
      ['2026-11-02', 90],
      ['2026-11-05', 100],
    ]);
    expect([leg.unit, leg.converted]).toEqual(['lb', false]);
  });

  it('a swap is its own series; bodyweight, band and assisted moves are left out', () => {
    const series = liftSeries(
      [
        row('2026-11-02', [
          set('leg-press', 1, { swapId: 'goblet-squat', weight: 30 }),
          set('leg-press', 2, { swapId: 'goblet-squat', weight: 35 }),
          set('chest-press', 1, { swapId: 'incline-pushup', weight: 0 }),
          set('seated-row', 1, { swapId: 'band-row', weight: 0 }),
          set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 40 }),
          set('seated-leg-curl', 1, { weight: 50 }),
        ]),
      ],
      'lb',
    );
    expect(series.map((s) => s.exerciseId).sort()).toEqual(['goblet-squat', 'seated-leg-curl']);
    expect(series.find((s) => s.exerciseId === 'goblet-squat')!.points[0].value).toBe(35);
  });

  it('one unit: as entered; mixed units: the profile unit for the chart only, and flagged', () => {
    const [kgOnly] = liftSeries([row('2026-11-02', [set('leg-press', 1, { weight: 40, unit: 'kg' })])], 'lb');
    expect([kgOnly.unit, kgOnly.converted, kgOnly.points[0].value]).toEqual(['kg', false, 40]);
    const [mixed] = liftSeries(
      [row('2026-11-02', [set('leg-press', 1, { weight: 40, unit: 'kg' })]), row('2026-11-09', [set('leg-press', 1, { weight: 100, unit: 'lb' })])],
      'lb',
    );
    expect([mixed.unit, mixed.converted]).toEqual(['lb', true]);
    expect(mixed.points.map((p) => [p.weight, p.unit, p.value])).toEqual([
      [40, 'kg', 88.2],
      [100, 'lb', 100],
    ]);
  });

  it('most recently done exercise first', () => {
    const series = liftSeries(
      [row('2026-11-02', [set('leg-press', 1)]), row('2026-11-09', [set('seated-leg-curl', 1)])],
      'lb',
    );
    expect(series.map((s) => s.exerciseId)).toEqual(['seated-leg-curl', 'leg-press']);
  });
});

it('geometry: a dot per session left to right, higher weight higher up, and a spoken summary', () => {
  const [leg] = liftSeries(
    [row('2026-11-02', [set('leg-press', 1, { weight: 90 })]), row('2026-11-30', [set('leg-press', 1, { weight: 120 })])],
    'lb',
  );
  const g = liftGeometry(leg, 320, 160);
  expect(g.dots).toHaveLength(2);
  expect(g.dots[1].x).toBeGreaterThan(g.dots[0].x);
  expect(g.dots[1].y).toBeLessThan(g.dots[0].y);
  expect(g.line).toMatch(/^M[\d.]+ [\d.]+ L/);
  expect(g.spoken).toBe('Leg press, top set from 90 lb on Nov 2 to 120 lb on Nov 30, 2 sessions');
  const one = liftGeometry({ ...leg, points: [leg.points[0]] }, 320, 160);
  expect([one.line, one.spoken]).toEqual([null, 'Leg press, top set 90 lb on Nov 2, 1 session']);
});

it('chart nits (QA): the unit above the axis, text that follows the font scale, one date under a single dot', () => {
  const [leg] = liftSeries([row('2026-11-02', [set('leg-press', 1, { weight: 90 })]), row('2026-11-30', [set('leg-press', 1, { weight: 120 })])], 'lb');
  const g = liftGeometry(leg, 320, liftChartHeight(1));
  expect([g.fontSize, g.unitLabel.text]).toEqual([12, 'lb']);
  expect(g.dateLabels.map((d) => [d.anchor, d.text])).toEqual([
    ['start', 'Nov 2'],
    ['end', 'Nov 30'],
  ]);
  // 200%: twice the text, a taller chart and a wider label column, so nothing overlaps
  const big = liftGeometry(leg, 320, liftChartHeight(2), 2);
  expect(big.fontSize).toBe(24);
  expect(liftChartHeight(2)).toBeGreaterThan(liftChartHeight(1));
  expect(big.plot.x0).toBeGreaterThan(g.plot.x0);
  // The unit's line (baseline at fontSize) clears the top tick's text (about 0.75 of a line above y0)
  expect(big.plot.y0 - 0.75 * big.fontSize).toBeGreaterThan(big.unitLabel.y + 0.25 * big.fontSize);
  expect(g.plot.y0 - 0.75 * g.fontSize).toBeGreaterThan(g.unitLabel.y + 0.25 * g.fontSize);
  // Capped at 2×
  expect(liftGeometry(leg, 320, liftChartHeight(3), 3).fontSize).toBe(24);
  // One session: its date sits under its dot
  const one = liftGeometry({ ...leg, points: [leg.points[0]] }, 320, liftChartHeight(1));
  expect(one.dateLabels).toEqual([{ x: one.dots[0].x, y: expect.any(Number), anchor: 'middle', text: 'Nov 2' }]);
});

describe('LiftChart card', () => {
  let db: Db;
  beforeEach(() => {
    setClock(() => Date.parse('2026-11-30T20:00:00.000Z'));
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
  });
  afterEach(async () => {
    // Unmount first (this runs before the library's own cleanup): a mounted live query would
    // otherwise subscribe to expo-sqlite's real feed when the change source resets
    await cleanup();
    setClock(null);
    setDbChangeSource(null);
  });
  const save = (i: number, localDate: string, sets: WorkoutSet[]) =>
    saveSession(db, {
      clientId: `d1000000-0000-4000-8000-00000000000${i}`,
      localDate,
      startedAt: `${localDate}T18:00:00.000Z`,
      endedAt: `${localDate}T18:45:00.000Z`,
      sequenceNo: i,
      sets,
      cardio: [],
      gymId: null,
    });
  const renderCard = () =>
    render(
      <ThemeProvider>
        <LiftChart db={db} units="imperial" />
      </ThemeProvider>,
    );

  it('nothing before a loaded lift is logged', async () => {
    await renderCard();
    expect(screen.queryByTestId('lift-chart-card')).toBeNull();
  });

  it('picks the latest exercise, switches with the chips, and says when units were converted', async () => {
    save(1, '2026-11-02', [set('leg-press', 1, { weight: 40, unit: 'kg' }), set('seated-leg-curl', 1, { weight: 50 })]);
    save(2, '2026-11-09', [set('leg-press', 1, { weight: 100 })]);
    await renderCard();
    expect(screen.getByRole('radio', { name: 'Leg press' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId('lift-last')).toHaveTextContent('Last: 100 lb on Nov 9');
    // "Last" is as entered: a last session in kg reads in kg, though the chart shows lb
    save(3, '2026-11-12', [set('leg-press', 1, { weight: 45, unit: 'kg' })]);
    await screen.findByText('Last: 45 kg on Nov 12');
    expect(screen.getByTestId('lift-converted')).toHaveTextContent('Shown in lb: some sessions were logged in kg, converted for this chart only.');
    await fireEvent.press(screen.getByRole('radio', { name: 'Seated leg curl' }));
    expect(screen.getByTestId('lift-last')).toHaveTextContent('Last: 50 lb on Nov 2');
    expect(screen.queryByTestId('lift-converted')).toBeNull();
  });
});
