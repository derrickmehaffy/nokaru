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
import { E1RM_MAX_REPS, estimatedOneRepMax, liftChartHeight, liftGeometry, liftSeries } from '../lifts';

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

describe('#1125: an assisted move charts its help, less is stronger (the PM)', () => {
  const series = () =>
    liftSeries(
      [
        row('2026-11-02', [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 50 }), set('lat-pulldown', 2, { swapId: 'assisted-pullup', weight: 40, reps: 6 })]),
        row('2026-11-09', [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 30, reps: 8 })]),
        row('2026-11-16', [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 0, reps: 5 })]),
      ],
      'lb',
    ).find((x) => x.exerciseId === 'assisted-pullup')!;

  it('each session\'s least help, no estimated 1RM', () => {
    const s = series();
    expect(s.assisted).toBe(true);
    expect(s.points.map((p) => [p.localDate, p.value, p.e1rm])).toEqual([
      ['2026-11-02', 40, null],
      ['2026-11-09', 30, null],
      ['2026-11-16', 0, null],
    ]);
  });

  it('the spoken summary says help, less is stronger, the least, and 0 as "no help"', () => {
    const g = liftGeometry(series(), 320, liftChartHeight());
    expect(g.spoken).toBe(
      'Assisted pull-up machine, help from 40 lb of help on Nov 2 to no help on Nov 16, 3 sessions. Less help is stronger; the least was no help on Nov 16',
    );
    expect(g.unitLabel.text).toBe('lb help');
    expect(g.e1rmLine).toBeNull();
  });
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

  it('a swap is its own series; bodyweight and band moves are left out; an assisted move is charted (#1125)', () => {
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
    expect(series.map((s) => s.exerciseId).sort()).toEqual(['assisted-pullup', 'goblet-squat', 'seated-leg-curl']);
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
  expect(g.spoken).toBe('Leg press, top set from 90 lb on Nov 2 to 120 lb on Nov 30, 2 sessions. Estimated one-rep max about 160 lb');
  const one = liftGeometry({ ...leg, points: [leg.points[0]] }, 320, 160);
  expect([one.line, one.spoken]).toEqual([null, 'Leg press, top set 90 lb on Nov 2, 1 session. Estimated one-rep max about 120 lb']);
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

describe('estimated one-rep max (Epley)', () => {
  it('weight × (1 + reps/30); one rep is the weight; past 12 reps, or no weight or reps, none', () => {
    expect(estimatedOneRepMax(100, 10)).toBeCloseTo(133.33, 2);
    expect(estimatedOneRepMax(100, 1)).toBe(100);
    expect(estimatedOneRepMax(100, E1RM_MAX_REPS)).toBeCloseTo(140, 5);
    expect(estimatedOneRepMax(100, E1RM_MAX_REPS + 1)).toBeNull();
    expect(estimatedOneRepMax(0, 5)).toBeNull();
    expect(estimatedOneRepMax(100, null)).toBeNull();
    expect(estimatedOneRepMax(100, 0)).toBeNull();
  });

  it('per session, the best estimate from done working sets (not necessarily the top set)', () => {
    const [leg] = liftSeries(
      [
        row('2026-11-02', [
          set('leg-press', 0, { warmup: true, weight: 300, reps: 5 }), // warm-ups never count
          set('leg-press', 1, { weight: 100, reps: 3 }), // 110
          set('leg-press', 2, { weight: 90, reps: 10 }), // 120: the best estimate, though not the top set
          set('leg-press', 3, { weight: 120, reps: null, done: false }),
        ]),
        row('2026-11-05', [set('leg-press', 1, { weight: 80, reps: 20 })]), // too many reps: none
      ],
      'lb',
    );
    expect(leg.points.map((p) => [p.value, p.e1rm])).toEqual([
      [100, 120],
      [80, null],
    ]);
  });

  it('converted with the series when units mix', () => {
    const [leg] = liftSeries([row('2026-11-02', [set('leg-press', 1, { weight: 40, unit: 'kg', reps: 6 })]), row('2026-11-05', [set('leg-press', 1, { weight: 100, reps: 6 })])], 'lb');
    // 40 kg × 1.2 = 48 kg = 105.8 lb; 100 lb × 1.2 = 120 lb
    expect(leg.points.map((p) => p.e1rm)).toEqual([105.8, 120]);
  });

  it('one session, sets in both units: each set is converted before they are compared (QA 2 on #386)', () => {
    // 150 lb × 10 = 200 lb; 70 kg × 10 = 93.3 kg = 205.8 lb: the kg set is the best estimate.
    // Compared without converting, 200 (lb) would beat 93.3 (kg)
    const [leg] = liftSeries([row('2026-11-02', [set('leg-press', 1, { weight: 150, reps: 10 }), set('leg-press', 2, { weight: 70, unit: 'kg', reps: 10 })])], 'lb');
    const e = leg.points[0].e1rm!;
    expect(leg.unit === 'lb' ? e : e * 2.20462).toBeCloseTo(205.8, 0);
  });

  it('the chart: a dashed line through the sessions with an estimate, inside the y-range, and spoken', () => {
    const [leg] = liftSeries([row('2026-11-02', [set('leg-press', 1, { weight: 100, reps: 10 })]), row('2026-11-05', [set('leg-press', 1, { weight: 105, reps: 10 })])], 'lb');
    const g = liftGeometry(leg, 300, 200);
    expect(g.e1rmLine).toMatch(/^M[\d.]+ [\d.]+ L/);
    expect(g.e1rmDots).toHaveLength(2);
    for (const d of g.e1rmDots) expect(d.y).toBeGreaterThanOrEqual(g.plot.y0 - 0.5);
    expect(g.spoken).toContain('Estimated one-rep max about 140 lb');
  });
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

  it('shows the estimate, labelled as one, with a legend; none from high-rep sets only', async () => {
    save(1, '2026-11-02', [set('leg-press', 1, { weight: 100, reps: 10 })]);
    save(2, '2026-11-09', [set('leg-press', 1, { weight: 110, reps: 8 })]);
    await renderCard();
    expect(screen.getByTestId('lift-e1rm')).toHaveTextContent('Estimated 1RM: about 139 lb, from your sets (reps of 12 or fewer)');
    // The legend is decoration (the caption and spoken summary say it): hidden from screen readers
    expect(screen.queryByText('Estimated 1RM')).toBeNull();
    expect(screen.getByText('Estimated 1RM', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('Top set', { includeHiddenElements: true })).toBeTruthy();
    await cleanup();
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
    save(1, '2026-11-02', [set('leg-press', 1, { weight: 60, reps: 20 })]);
    await renderCard();
    expect(screen.getByTestId('lift-last')).toBeOnTheScreen();
    expect(screen.queryByTestId('lift-e1rm')).toBeNull();
  });

  it('#1125: an assisted move\'s card says help, its least, and "No help" at 0', async () => {
    save(1, '2026-11-02', [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 40 })]);
    save(2, '2026-11-09', [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 0, reps: 5 })]);
    await renderCard();
    expect(screen.getByTestId('lift-sub')).toHaveTextContent('Help (less is stronger)');
    expect(screen.getByTestId('lift-last')).toHaveTextContent('Last: no help on Nov 9');
    expect(screen.getByTestId('lift-least-help')).toHaveTextContent('Least help: no help on Nov 9');
    expect(screen.queryByTestId('lift-e1rm')).toBeNull();
  });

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
