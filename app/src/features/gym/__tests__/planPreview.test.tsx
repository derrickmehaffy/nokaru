/**
 * (4a) The plan preview: the next session as Start will open it (the same draft builder and
 * inputs as initDraft, in memory, never saved), Move's "See the plan", the estimate, and the
 * layouts (cover first: the owner's screen at the gym).
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { exerciseLoad, type WeightUnit } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { outbox, syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { keepLift } from '../keptLifts';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { saveSession } from '../data';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { initDraft } from '../GymDayScreen';
import { MoveSummary } from '../MoveSummary';
import type { SlotId } from '../library';
import { PlanPreview } from '../PlanPreview';
import { estimateMinutes, previewPlan, previewRows, type PreviewRow } from '../preview';
import { firstTimeLine } from '../progress';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY, type ReadinessTier } from '../readiness';
import type { WorkoutSet } from '../schema';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));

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

const T = Date.parse('2026-11-29T18:00:00.000Z');
const COVER = { width: 360, height: 840 };
const INNER = { width: 752, height: 835 };
const UUID = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;
let seq: number;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  seq = 0;
  setDims({ ...COVER, fontScale: 1 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  readiness('start');
});
afterEach(() => {
  jest.useRealTimers();
  Storage.removeItemSync(DRAFT_KEY);
});

function readiness(tier: ReadinessTier | null, cleared = tier !== 'hold' && tier !== 'refer') {
  resetReadinessCache();
  if (tier === null) {
    Storage.removeItemSync('gym.readiness');
    return;
  }
  setReadiness({ tier, date: '2026-11-29', cleared, notes: { disease: false, joint: false } });
}

const sets = (exerciseId: string, weight: number, reps: number[], unit: WeightUnit = 'lb', swapId?: string): WorkoutSet[] =>
  reps.map((r, i) => ({ exerciseId, ...(swapId ? { swapId } : {}), setIndex: i + 1, warmup: false, weight, unit, reps: r, done: true }));

function train(all: WorkoutSet[], gymId: string | null = null) {
  const n = ++seq;
  const day = `2026-11-${String(n).padStart(2, '0')}T18:00:00.000Z`;
  saveSession(db, { clientId: UUID(n), localDate: day.slice(0, 10), startedAt: day, endedAt: day, sequenceNo: n, sets: all, cardio: [], gymId });
}

/** Six sessions of every main lift: the next session is week 2 (two working sets). */
function trainWeek1(unit: WeightUnit = 'lb') {
  const w = unit === 'lb' ? 100 : 40;
  for (let i = 0; i < 3; i++) {
    train([
      ...sets('leg-press', w, [12, 12], unit),
      ...sets('chest-press', w, [12, 10], unit),
      ...sets('seated-row', w, [12, 12], unit),
      ...sets('lat-pulldown', w, [12, 12], unit),
      ...sets('seated-leg-curl', w, [12, 12], unit),
      ...sets('shoulder-press', w, [12, 12], unit),
    ]);
  }
}

const lifts = (rows: PreviewRow[]) => rows.filter((r): r is Extract<PreviewRow, { kind: 'lift' }> => r.kind === 'lift');
const lift = (rows: PreviewRow[], slot: string) => lifts(rows).find((r) => r.slot === slot)!;

function wrap(node: React.ReactNode) {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <SheetRoot>{node}</SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const handlers = () => ({ onStart: jest.fn(), onBack: jest.fn(), onUnavailable: jest.fn() });
async function openPreview(h = handlers()) {
  await render(wrap(<PlanPreview db={db} {...h} />));
  return h;
}

/** Every accessibilityLabel, plus any text no label covers: what a screen reader says. */
function spokenWords(): string[] {
  const out: string[] = [];
  type Node = { props?: Record<string, unknown>; children?: (Node | string)[] | null };
  const walk = (node: Node | string | null, labelled: boolean) => {
    if (node === null) return;
    if (typeof node === 'string') {
      if (!labelled) out.push(node);
      return;
    }
    const label = node.props?.accessibilityLabel;
    if (typeof label === 'string') out.push(label);
    for (const c of node.children ?? []) walk(c, labelled || typeof label === 'string');
  };
  const tree = screen.toJSON() as Node | Node[] | null;
  for (const n of Array.isArray(tree) ? tree : [tree]) walk(n, false);
  return out;
}

describe('the preview is the draft Start creates', () => {
  /** What Start fixes for the session: everything but its id and start time. */
  const plan = (d: ReturnType<typeof initDraft>) => ({
    sequenceNo: d.sequenceNo,
    localDate: d.localDate,
    gymClientId: d.gymClientId,
    equipment: d.equipment,
    exercises: d.exercises,
    holdIncrease: d.holdIncrease,
    suggested: d.suggested,
  });

  it('at a gym with swaps: the same exercises, swaps and starting weights, and nothing is saved', () => {
    const hotel = createGym(db, { name: 'Hotel', preset: 'hotel', isDefault: true });
    trainWeek1();
    const p = previewPlan(db);
    // The preview never writes: no draft, no outbox op.
    expect(loadDraft()).toBeNull();
    const queued = db.select().from(outbox).all().length;
    previewRows(p);
    expect(db.select().from(outbox).all().length).toBe(queued);
    const started = initDraft(db);
    expect(plan(p.draft)).toEqual(plan(started));
    expect(p.draft.gymClientId).toBe(hotel.clientId);
    // The hotel has swaps or skips: the preview shows them.
    const rows = previewRows(p);
    expect(rows.some((r) => r.kind === 'skip' || (r.kind === 'lift' && r.swap !== null))).toBe(true);
    for (const r of lifts(rows)) {
      const x = started.exercises[r.slot as SlotId];
      expect(r.variantId).toBe(x.exercise);
      if (r.weight !== null) expect(r.weight).toBe(`${x.weightText} ${x.unit}`);
    }
  });

  it('the starting weight is the suggestion, and the why line is the gym card\'s', () => {
    trainWeek1();
    const rows = previewRows(previewPlan(db));
    expect(lift(rows, 'leg-press')).toMatchObject({
      title: 'Leg press · 2 × 10–12',
      weight: '105 lb',
      why: 'Up 5 lb from last time: 12 on every set',
    });
    // Not 12 on every set: the same weight, said about today (PM: never "Next time" here).
    expect(lift(rows, 'chest-press')).toMatchObject({ weight: '100 lb', why: 'Same as last time: 100 lb', whyNamesWeight: true });
    expect(lift(rows, 'chest-press').label).toBe('Chest press, 2 sets of 10 to 12. Same as last time: 100 pounds.');
    expect(lift(rows, 'leg-press').label).toBe('Leg press, 2 sets of 10 to 12, 105 pounds. Up 5 pounds from last time: 12 on every set. Light warm-up set first, about half weight.');
  });

  it('a start-light readiness result: no increase, and the line says why', () => {
    trainWeek1();
    readiness('caution');
    const rows = previewRows(previewPlan(db));
    expect(lift(rows, 'leg-press')).toMatchObject({ weight: '100 lb', why: copy['hint.startLight'] });
  });

  it('first time: a loaded lift says to pick a weight, with no weight shown', () => {
    const rows = previewRows(previewPlan(db));
    expect(lifts(rows)).toHaveLength(6);
    for (const r of lifts(rows)) {
      expect(r).toMatchObject({ weight: null, why: 'Pick a weight you could lift about 15 times', title: expect.stringMatching(/ · 1 × 10–12$/) });
    }
  });

  it('first time, by load: bodyweight aims for the range, a band picks a band, assisted picks help', () => {
    createGym(db, { name: 'Home', preset: 'bodyweight-bands', isDefault: true });
    const rows = lifts(previewRows(previewPlan(db)));
    const byLoad = (load: string) => rows.filter((r) => exerciseLoad(r.variantId) === load);
    expect(byLoad('bodyweight').length).toBeGreaterThan(0);
    expect(byLoad('band').length).toBeGreaterThan(0);
    for (const r of byLoad('bodyweight')) {
      expect(r.why).toBe('Bodyweight · aim for 10–12');
      expect(r.label).toContain('Bodyweight · aim for 10 to 12.');
    }
    for (const r of byLoad('band')) expect(r.why).toBe('Pick a band you could pull about 15 times');
    // The same helper for every load (the assisted machine needs a gym that has one).
    expect(firstTimeLine('assisted-pullup', [10, 12])).toBe('Pick enough help to do about 12');
    expect(firstTimeLine('leg-press', [10, 12])).toBe('Pick a weight you could lift about 15 times');
    expect(firstTimeLine('box-squat-bw', [10, 12])).toBe('Bodyweight · aim for 10–12');
    expect(firstTimeLine('band-row', [10, 12])).toBe('Pick a band you could pull about 15 times');
  });

  it.each<[WeightUnit, number, string, string]>([
    ['lb', 100, 'Same as last time: 100 lb', 'Same as last time: 100 pounds.'],
    ['kg', 40, 'Same as last time: 40 kg (88.2 lb)', 'Same as last time: 40 kilograms, 88.2 pounds.'],
  ])('not increasing, %s: "Same as last time" with the weight, said once', (unit, w, why, said) => {
    train(sets('chest-press', w, [12, 10], unit));
    const r = lift(previewRows(previewPlan(db)), 'chest-press');
    expect(r).toMatchObject({ why, whyNamesWeight: true });
    expect(r.label).toBe(`Chest press, 1 set of 10 to 12. ${said}`);
  });

  it('a loaded lift last done at 0: the first-time line, no "0 lb", in the row and the inner detail', async () => {
    train([...sets('leg-press', 0, [10]), ...sets('chest-press', 60, [10])]);
    const r = lift(previewRows(previewPlan(db)), 'leg-press');
    expect(r).toMatchObject({ weight: null, weightSaid: null, why: 'Pick a weight you could lift about 15 times', whyNamesWeight: false });
    expect(`${r.why} ${r.label}`).not.toMatch(/\b0 (lb|pounds)\b/);
    // Chest press at 60 is unchanged.
    expect(lift(previewRows(previewPlan(db)), 'chest-press')).toMatchObject({ weight: '60 lb', why: 'Same as last time: 60 lb' });
    setDims({ ...INNER, fontScale: 1 });
    await openPreview();
    // Leg press is the first lift, so it is the detail shown: no "Start at 0 lb".
    expect(screen.getByTestId('plan-detail-leg-press')).toBeOnTheScreen();
    expect(screen.queryByTestId('plan-detail-start')).toBeNull();
    expect(screen.getByTestId('plan-detail-why')).toHaveTextContent('Pick a weight you could lift about 15 times');
    // Only last time's record may say 0 ("Last time: 0 lb × 10" is what was logged).
    expect(screen.queryAllByText(/\b0 lb\b/).map((t) => t.props.testID)).toEqual(['plan-detail-last']);
    expect(spokenWords().filter((w) => /\b0 pounds\b/.test(w) && !w.startsWith('Last time'))).toEqual([]);
  });

  it.each<[WeightUnit, number, string]>([
    ['lb', 30, 'Same as last time: 30 lb of help'],
    ['kg', 15, 'Same as last time: 15 kg (33.1 lb) of help'],
    ['lb', 0, 'Same as last time: no help'],
  ])('assisted, not changing (%s %s): the same help', (unit, w, why) => {
    train(sets('lat-pulldown', w, w === 0 ? [12] : [12, 10], unit, 'assisted-pullup'));
    expect(lift(previewRows(previewPlan(db)), 'lat-pulldown').why).toBe(why);
  });

  it('never says "Next time" in the preview', async () => {
    trainWeek1();
    train(sets('lat-pulldown', 0, [12], 'lb', 'assisted-pullup'));
    const rows = previewRows(previewPlan(db));
    for (const r of lifts(rows)) expect(`${r.why} ${r.whySaid} ${r.label}`).not.toMatch(/next time/i);
    for (const dims of [COVER, INNER]) {
      setDims({ ...dims, fontScale: 1 });
      await openPreview();
      expect(screen.queryAllByText(/next time/i)).toEqual([]);
      expect(spokenWords().filter((w) => /next time/i.test(w))).toEqual([]);
      await act(async () => screen.unmount());
    }
  });

  it('assisted: the weight is help, and less help says so', () => {
    train(sets('lat-pulldown', 30, [12], 'lb', 'assisted-pullup'));
    const rows = previewRows(previewPlan(db));
    expect(lift(rows, 'lat-pulldown')).toMatchObject({
      variantId: 'assisted-pullup',
      weight: '25 lb of help',
      why: '5 lb less help: 12 on every set',
      swap: 'Instead of Lat pulldown',
    });
  });

  it('bodyweight: reps only, never a weight', () => {
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    const rows = previewRows(previewPlan(db));
    const bw = lifts(rows).filter((r) => r.variantId === 'box-squat-bw');
    expect(bw).toHaveLength(1);
    expect(bw[0]).toMatchObject({ weight: null, swap: 'Instead of Leg press' });
  });

  it('kg: the weight in kg, snapped to the grid, and the line names it', () => {
    train(sets('leg-press', 41, [12, 12], 'kg'));
    const rows = previewRows(previewPlan(db));
    expect(lift(rows, 'leg-press')).toMatchObject({ weight: '42.5 kg (93.7 lb)', why: 'Up to 42.5 kg (93.7 lb): 12 on every set' });
    expect(lift(rows, 'leg-press').label).toContain('42.5 kilograms, 93.7 pounds. Up to 42.5 kilograms, 93.7 pounds: 12 on every set.');
  });
});

describe('kept lifts: the preview shows what Start will give (PM, after QA 1 on #794)', () => {
  afterEach(() => useAppConfig.setState({ liftLibrary: false }));

  it('appended after the plan’s lifts, as Start appends them: Kept, and "Not set up" where this gym can’t do one', () => {
    useAppConfig.setState({ liftLibrary: true });
    createGym(db, { name: 'Northside', preset: 'big-box', isDefault: true });
    // The deadlift kept first: the gym day still lists the lifts done today before the not-set-up ones (QA 1 on #797)
    keepLift(db, 'barbell-deadlift', '2026-11-01T10:00:00.000Z');
    keepLift(db, 'db-row', '2026-11-02T10:00:00.000Z');
    const p = previewPlan(db);
    const started = initDraft(db);
    expect(p.draft.added?.map((a) => [a.id, a.kept, a.notSetUp])).toEqual(started.added?.map((a) => [a.id, a.kept, a.notSetUp]));
    const rows = previewRows(p);
    const tail = rows.slice(-2);
    expect(tail[0]).toMatchObject({ kind: 'lift', slot: 'db-row', badge: copy['lift.added.kept.badge'] });
    expect(tail[1]).toMatchObject({ kind: 'skip', slot: 'barbell-deadlift' });
    expect((tail[1] as { text: string }).text).toContain(fmt('lift.notSetUp', { gym: 'Northside' }));
  });

  it('with no gym: "Not set up at this gym", the picker’s words', () => {
    useAppConfig.setState({ liftLibrary: true });
    keepLift(db, 'barbell-deadlift');
    const row = previewRows(previewPlan(db)).find((r) => r.slot === 'barbell-deadlift') as { kind: string; text: string };
    expect(row.kind).toBe('skip');
    expect(row.text).toContain(fmt('lift.notSetUp', { gym: copy['picker.gym.none'] }));
    expect(row.text).toContain('Not set up at this gym');
  });

  it('none while the server doesn’t take added lifts', () => {
    keepLift(db, 'db-row');
    useAppConfig.setState({ liftLibrary: false });
    expect(previewPlan(db).draft.added).toBeUndefined();
    expect(previewRows(previewPlan(db)).every((r) => r.slot !== 'db-row')).toBe(true);
  });

  it('on screen: the kept lift’s row with its badge, and the header counts it', async () => {
    useAppConfig.setState({ liftLibrary: true });
    keepLift(db, 'db-row');
    setDims({ ...COVER, fontScale: 1 });
    await openPreview();
    expect(screen.getByTestId('plan-badge-db-row')).toHaveTextContent(copy['lift.added.kept.badge']);
    expect(screen.getByTestId('plan-header-sub')).toHaveTextContent(/· 7 lifts/);
    // No line limit on a row's title: a long name wraps and its reps stay visible at large text (QA 1 on #797)
    expect(screen.getByTestId('plan-title-db-row').props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('plan-title-leg-press').props.numberOfLines).toBeUndefined();
  });
});

describe('estimateMinutes', () => {
  it('week 1 is about 40 min, weeks 2 and up about 50', () => {
    expect(estimateMinutes(previewPlan(db).draft)).toBe(40);
    trainWeek1();
    expect(estimateMinutes(previewPlan(db).draft)).toBe(50);
  });

  it('warm-up + finisher + 2¼ per working set + 1½ per warm-up set + 1 per lift, rounded to 5', () => {
    trainWeek1();
    const d = previewPlan(db).draft;
    // One lift only: 5 + 10 + its sets.
    const only = { ...d, exercises: Object.fromEntries(Object.entries(d.exercises).map(([k, v]) => [k, k === 'leg-press' ? v : { ...v, exercise: null, status: 'skip' as const, sets: [] }])) } as typeof d;
    // leg-press: a warm-up set and 2 working sets: 15 + 1.5 + 4.5 + 1 = 22 → 20.
    expect(estimateMinutes(only)).toBe(20);
    // Nothing possible: the warm-up and finisher alone.
    const none = { ...only, exercises: { ...only.exercises, 'leg-press': { ...only.exercises['leg-press'], exercise: null, sets: [] } } };
    expect(estimateMinutes(none)).toBe(15);
  });

  it('the gym day header uses the same estimate', async () => {
    const { GymDayScreen } = jest.requireActual<typeof import('../GymDayScreen')>('../GymDayScreen');
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('gym-header-sub')).toHaveTextContent(/^~40 min · 6 lifts/);
  });
});

describe('the gym card\'s first-time line is the preview\'s', () => {
  // PM: the card and the preview can't disagree. Every load in a fixture: the default (no gym)
  // is all loaded machines; a gym with only bands and an assisted machine gives bodyweight
  // (box squat, incline push-up), band (band row) and assisted (assisted pull-up).
  it.each<[string, Record<string, object> | null]>([
    ['loaded', null],
    ['bodyweight, band and assisted', { bands: {}, 'assisted-pullup': {} }],
  ])('%s', async (_name, equipment) => {
    if (equipment) createGym(db, { name: 'Home', preset: null, equipment, isDefault: true });
    const rows = lifts(previewRows(previewPlan(db)));
    const loads = new Set(rows.map((r) => exerciseLoad(r.variantId)));
    if (equipment) expect([...loads].sort()).toEqual(['assisted', 'band', 'bodyweight']);
    else expect([...loads]).toEqual(['external']);
    const { GymDayScreen } = jest.requireActual<typeof import('../GymDayScreen')>('../GymDayScreen');
    await render(wrap(<GymDayScreen db={db} />));
    for (const r of rows) {
      const row = screen.queryByTestId(`row-${r.slot}`);
      if (row) await fireEvent.press(row);
      const line = screen.getByTestId(`first-time-${r.slot}`);
      expect(line).toHaveTextContent(r.why);
      expect(line.props.accessibilityLabel).toBe(r.whySaid);
    }
  });
});

describe('Move: See the plan', () => {
  const move = (onPlan = jest.fn()) => render(wrap(<MoveSummary db={db} onStart={jest.fn()} onPlan={onPlan} />));

  it('is offered beside Start once the readiness check is cleared, and opens the plan', async () => {
    const onPlan = jest.fn();
    await move(onPlan);
    expect(screen.getByTestId('move-start')).toHaveTextContent(copy['move.start']);
    await fireEvent.press(screen.getByTestId('move-see-plan'));
    expect(onPlan).toHaveBeenCalledTimes(1);
  });

  it('is not offered while a session is open (Resume)', async () => {
    saveDraft(initDraft(db));
    await move();
    expect(screen.getByTestId('move-start')).toHaveTextContent('Resume workout');
    expect(screen.queryByTestId('move-see-plan')).toBeNull();
  });

  it('is not offered before the readiness check, nor while the plan is held', async () => {
    readiness(null);
    await move();
    expect(screen.queryByTestId('move-see-plan')).toBeNull();
    await act(async () => screen.unmount());
    readiness('hold', false);
    await move();
    expect(screen.getByTestId('move-held')).toBeOnTheScreen();
    expect(screen.queryByTestId('move-see-plan')).toBeNull();
  });
});

describe('the preview screen', () => {
  it('cover: the header, the gym, the warm-up, the lifts, the finisher; Start pinned above the inset', async () => {
    trainWeek1();
    await openPreview();
    expect(screen.getByTestId('plan-header')).toHaveTextContent('Full body · Week 2');
    expect(screen.getByTestId('plan-header-sub')).toHaveTextContent('~50 min · 6 lifts');
    expect(screen.getByTestId('plan-warmup')).toHaveTextContent(/^Warm-up cardio · 5 min/);
    expect(screen.getByTestId('plan-title-leg-press')).toHaveTextContent('Leg press · 2 × 10–12');
    expect(screen.getByTestId('plan-why-leg-press')).toHaveTextContent('105 lb · Up 5 lb from last time: 12 on every set');
    expect(screen.getByTestId('plan-finisher')).toHaveTextContent(/^Finisher · 10 min/);
    // Start is outside the list, its footer padded by the navigation bar's inset (48).
    expect(screen.getByTestId('plan-list')).not.toContainElement(screen.getByTestId('plan-start'));
    expect(screen.getByTestId('plan-footer')).toHaveStyle({ paddingBottom: 56 });
    expect(loadDraft()).toBeNull();
  });

  it('Start session hands over to the gym day; Back goes back', async () => {
    const h = await openPreview();
    await fireEvent.press(screen.getByTestId('plan-start'));
    expect(h.onStart).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('plan-back'));
    expect(h.onBack).toHaveBeenCalledTimes(1);
    expect(h.onUnavailable).not.toHaveBeenCalled();
  });

  it('with a session open, or before the readiness check, it hands over at once', async () => {
    saveDraft(initDraft(db));
    const h = await openPreview();
    expect(h.onUnavailable).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('plan-start')).toBeNull();
    await act(async () => screen.unmount());
    Storage.removeItemSync(DRAFT_KEY);
    readiness(null);
    const h2 = await openPreview();
    expect(h2.onUnavailable).toHaveBeenCalledTimes(1);
  });

  it('the gym chip opens the picker, and the preview re-runs for the gym picked', async () => {
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    createGym(db, { name: 'Home', preset: 'bodyweight' });
    await openPreview();
    expect(screen.getByTestId('plan-title-leg-press')).toHaveTextContent(/^Leg press/);
    await fireEvent.press(screen.getByTestId('plan-gym-chip'));
    await fireEvent.press(screen.getByText('Home'));
    await fireEvent.press(screen.getByText('This session'));
    expect(screen.getByTestId('plan-gym-chip-text')).toHaveTextContent(/^At Home/);
    expect(screen.getByTestId('plan-title-leg-press')).toHaveTextContent(/^Bodyweight box squat/);
    expect(loadDraft()).toBeNull();
  });

  it('inner: two panes, the selected lift\'s detail on the right with last time and the setup', async () => {
    setDims({ ...INNER, fontScale: 1 });
    trainWeek1();
    await openPreview();
    expect(screen.getByTestId('plan-panes')).toBeOnTheScreen();
    // The first lift is selected; its detail says where it starts and why, and last time's sets.
    expect(screen.getByTestId('plan-row-leg-press').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('plan-detail-start')).toHaveTextContent('Start at 105 lb');
    expect(screen.getByTestId('plan-detail-last')).toHaveTextContent('Last time: 100 lb × 12/12');
    await fireEvent.press(screen.getByTestId('plan-row-chest-press'));
    expect(screen.getByTestId('plan-detail-chest-press')).toBeOnTheScreen();
    expect(screen.getByTestId('plan-detail-start')).toHaveTextContent('Start at 100 lb');
    // Start sits under the right pane, not in the list.
    expect(screen.getByTestId('plan-pane')).toContainElement(screen.getByTestId('plan-start'));
  });

  it('inner: a first-time lift opens its setup tips', async () => {
    setDims({ ...INNER, fontScale: 1 });
    await openPreview();
    expect(screen.getByTestId('plan-howto').props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.queryByTestId('plan-detail-start')).toBeNull();
  });

  it.each([
    ['cover', COVER],
    ['inner', INNER],
  ] as const)('200%% text on the %s: a one-line top bar, titles up to two lines, the why lines never cut', async (_where, dims) => {
    setDims({ ...dims, fontScale: 2 });
    trainWeek1();
    await openPreview();
    // The gym day's slim top bar (#253): one line, outside the list, so it never grows.
    expect(screen.getByTestId('plan-header').props.numberOfLines).toBe(1);
    expect(screen.getByTestId('plan-list')).not.toContainElement(screen.getByTestId('plan-header'));
    // Only the top bar and the lift titles have a line cap; everything else wraps.
    type Node = { type: string; props: Record<string, unknown>; children?: (Node | string)[] | null };
    const capped: { lines: unknown; text: string }[] = [];
    const textOf = (n: Node | string): string => (typeof n === 'string' ? n : (n.children ?? []).map(textOf).join(''));
    const walk = (n: Node | string) => {
      if (typeof n === 'string') return;
      if (n.props.numberOfLines !== undefined) capped.push({ lines: n.props.numberOfLines, text: textOf(n) });
      (n.children ?? []).forEach(walk);
    };
    const tree = screen.toJSON() as Node | Node[];
    (Array.isArray(tree) ? tree : [tree]).forEach(walk);
    const names = ['Leg press', 'Chest press', 'Seated row', 'Lat pulldown', 'Seated leg curl', 'Shoulder press'];
    for (const c of capped) {
      if (c.lines === 1) expect(c.text).toBe('Full body · Week 2');
      else {
        expect(c.lines).toBe(2);
        expect(names.some((nm) => c.text.startsWith(nm))).toBe(true);
      }
    }
    if (dims === COVER) expect(screen.getByTestId('plan-why-leg-press').props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('plan-start')).toBeOnTheScreen();
  });
});

describe('spoken units: never "lb" or "kg" in what the preview says', () => {
  it.each([
    ['lb', 'cover', COVER],
    ['kg', 'cover', COVER],
    ['lb', 'inner', INNER],
    ['kg', 'inner', INNER],
  ] as const)('%s on the %s', async (unit, _where, dims) => {
    setDims({ ...dims, fontScale: 1 });
    trainWeek1(unit);
    train(sets('lat-pulldown', unit === 'lb' ? 30 : 20, [12], unit, 'assisted-pullup'));
    await openPreview();
    const said = spokenWords();
    const word = unit === 'lb' ? 'pounds' : 'kilograms';
    expect(said.some((s) => s.startsWith('Leg press, 2 sets of 10 to 12, ') && s.includes(word))).toBe(true);
    expect(said.filter((s) => /\b(lb|kg)\b/.test(s))).toEqual([]);
    // The visible text keeps the short unit.
    expect(screen.getAllByText(new RegExp(`\\b${unit}\\b`)).length).toBeGreaterThan(0);
  });
});
