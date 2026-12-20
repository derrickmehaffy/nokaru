/**
 * (c) On the gym day: a new session's weight field starts at the progression's suggestion. "Last
 * time" stays, and when the field started at a changed weight, a line explains today's number in
 * place of the "Next time" hint. A start-light readiness result keeps last time's weight and says
 * so in place of the increase. A resumed draft keeps its weights. And the screen reader never hears "lb" or "kg": every spoken label says pounds or
 * kilograms (QA on #210), while the visible text is unchanged.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { WeightUnit } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { saveSession } from '../data';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY, type ReadinessTier } from '../readiness';
import type { WorkoutSet } from '../schema';
import { SETUP_SEEN_KEY } from '../setupSeen';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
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
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  readiness('start');
});
afterEach(() => {
  useProfile.setState({ profile: null });
  jest.useRealTimers();
  Storage.removeItemSync(DRAFT_KEY);
});

function readiness(tier: ReadinessTier) {
  resetReadinessCache();
  setReadiness({ tier, date: '2026-11-29', cleared: tier === 'hold' || tier === 'refer', notes: { disease: false, joint: false } });
}

const sets = (exerciseId: string, weight: number, reps: number[], unit: WeightUnit = 'lb'): WorkoutSet[] =>
  reps.map((r, i) => ({ exerciseId, setIndex: i + 1, warmup: false, weight, unit, reps: r, done: true }));

function train(all: WorkoutSet[], gymId: string | null = null) {
  const n = ++seq;
  const day = `2026-11-${String(n).padStart(2, '0')}T18:00:00.000Z`;
  saveSession(db, { clientId: UUID(n), localDate: day.slice(0, 10), startedAt: day, endedAt: day, sequenceNo: n, sets: all, cardio: [], gymId });
}

async function openDay() {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

const weightOf = (slot: string) => screen.getByTestId(`weight-${slot}`).props.value as string;

describe('the weight field starts at the suggestion', () => {
  /** The line under "Last time": what it shows, and what a screen reader says. */
  const line = (slot: string) => {
    const el = screen.getByTestId(`hint-${slot}`);
    return { shown: String(el.props.children), said: el.props.accessibilityLabel as string };
  };

  it('12 on every set: last time + 5 lb, and the line says why today is 105', async () => {
    train(sets('leg-press', 100, [12, 12]));
    await openDay();
    expect(weightOf('leg-press')).toBe('105');
    expect(screen.getByTestId('last-leg-press')).toHaveTextContent('Last time: 100 lb × 12/12');
    expect(line('leg-press')).toEqual({ shown: 'Up 5 lb from last time: 12 on every set', said: 'Up 5 pounds from last time: 12 on every set' });
    expect(screen.queryByText(/Next time/)).toBeNull();
  });

  it('back-off: down to the earlier weight, and the line says why', async () => {
    train(sets('leg-press', 85, [12, 12]));
    train(sets('leg-press', 90, [7, 6]));
    await openDay();
    expect(weightOf('leg-press')).toBe('85');
    expect(line('leg-press')).toEqual({
      shown: 'Down to 85 lb: under 8 reps after the last increase',
      said: 'Down to 85 pounds: under 8 reps after the last increase',
    });
  });

  it('assisted: one step less help, and the line says why', async () => {
    train([{ exerciseId: 'lat-pulldown', swapId: 'assisted-pullup', setIndex: 1, warmup: false, weight: 30, unit: 'lb', reps: 12, done: true }]);
    await openDay();
    await fireEvent.press(screen.getByTestId('row-lat-pulldown'));
    expect(weightOf('lat-pulldown')).toBe('25');
    expect(line('lat-pulldown')).toEqual({ shown: '5 lb less help: 12 on every set', said: '5 pounds less help: 12 on every set' });
  });

  it('no change (not 12 on every set): last time\'s weight and the "Next time" hint, as before', async () => {
    train(sets('leg-press', 100, [12, 10]));
    await openDay();
    expect(weightOf('leg-press')).toBe('100');
    expect(line('leg-press').shown).toBe('Next time: same weight, aim for 12 on every set');
  });

  it('a small weight where a step is over 10% (repsTo15): last time\'s weight and the "Next time" hint', async () => {
    train(sets('leg-press', 40, [12, 12]));
    await openDay();
    expect(weightOf('leg-press')).toBe('40');
    expect(line('leg-press').shown).toBe('Next time: same weight, aim for 15 reps');
  });

  it('first time: a blank field and no line', async () => {
    await openDay();
    expect(weightOf('leg-press')).toBe('');
    expect(screen.queryByTestId('hint-leg-press')).toBeNull();
  });

  it('this gym\'s history wins over a newer session at another gym', async () => {
    const here = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    const there = createGym(db, { name: 'Hotel', preset: 'big-box' });
    train(sets('leg-press', 100, [12, 12]), here.clientId);
    train(sets('leg-press', 60, [8]), there.clientId);
    await openDay();
    expect(weightOf('leg-press')).toBe('105');
  });

  it('kg, from an off-grid weight: on the 2.5 kg grid', async () => {
    train(sets('leg-press', 41, [12, 12], 'kg'));
    await openDay();
    expect(weightOf('leg-press')).toBe('42.5');
    // 41 to 42.5 is not the normal step: the line names today's weight (PM: never "Up 1.5 kg").
    expect(line('leg-press')).toEqual({ shown: 'Up to 42.5 kg (93.7 lb): 12 on every set', said: 'Up to 42.5 kilograms, 93.7 pounds: 12 on every set' });
  });

  // PM rule: the normal step (5 lb, 2.5 kg, or one help step) says the change; a snap to the grid
  // that makes it a different amount names today's weight instead.
  it.each<[string, WeightUnit, number, string, string, string]>([
    ['up, lb, the normal step', 'lb', 100, '105', 'Up 5 lb from last time: 12 on every set', 'Up 5 pounds from last time: 12 on every set'],
    ['up, lb, snapped', 'lb', 102, '105', 'Up to 105 lb: 12 on every set', 'Up to 105 pounds: 12 on every set'],
    ['up, kg, the normal step', 'kg', 40, '42.5', 'Up 2.5 kg (5.5 lb) from last time: 12 on every set', 'Up 2.5 kilograms, 5.5 pounds from last time: 12 on every set'],
    ['up, kg, snapped', 'kg', 41, '42.5', 'Up to 42.5 kg (93.7 lb): 12 on every set', 'Up to 42.5 kilograms, 93.7 pounds: 12 on every set'],
  ])('%s', async (_name, unit, from, field, shown, said) => {
    train(sets('leg-press', from, [12, 12], unit));
    await openDay();
    expect(weightOf('leg-press')).toBe(field);
    expect(line('leg-press')).toEqual({ shown, said });
  });

  it.each<WeightUnit>(['lb', 'kg'])('at the 2000 %s cap: the field keeps 2000, and the line never claims a change', async (unit) => {
    train(sets('leg-press', 2000, [12, 12], unit));
    await openDay();
    expect(weightOf('leg-press')).toBe('2000');
    expect(line('leg-press')).toEqual({ shown: fmt('hint.holdWeight', { reps: 12 }), said: fmt('hint.holdWeight', { reps: 12 }) });
    expect(screen.queryByText(/^Up /)).toBeNull();
  });

  it.each<[string, WeightUnit, number, string, string, string]>([
    ['less help, lb, the normal step', 'lb', 30, '25', '5 lb less help: 12 on every set', '5 pounds less help: 12 on every set'],
    ['less help, lb, snapped', 'lb', 32, '30', 'Help down to 30 lb: 12 on every set', 'Help down to 30 pounds: 12 on every set'],
    ['less help, kg, the normal step', 'kg', 20, '17.5', '2.5 kg (5.5 lb) less help: 12 on every set', '2.5 kilograms, 5.5 pounds less help: 12 on every set'],
    ['less help, kg, snapped', 'kg', 21, '20', 'Help down to 20 kg (44.1 lb): 12 on every set', 'Help down to 20 kilograms, 44.1 pounds: 12 on every set'],
  ])('%s', async (_name, unit, from, field, shown, said) => {
    train([{ exerciseId: 'lat-pulldown', swapId: 'assisted-pullup', setIndex: 1, warmup: false, weight: from, unit, reps: 12, done: true }]);
    await openDay();
    await fireEvent.press(screen.getByTestId('row-lat-pulldown'));
    expect(weightOf('lat-pulldown')).toBe(field);
    expect(line('lat-pulldown')).toEqual({ shown, said });
  });

  it.each<[WeightUnit, number, number, string, string]>([
    ['lb', 85, 90, 'Down to 85 lb: under 8 reps after the last increase', 'Down to 85 pounds: under 8 reps after the last increase'],
    ['lb', 87, 92, 'Down to 85 lb: under 8 reps after the last increase', 'Down to 85 pounds: under 8 reps after the last increase'],
    ['kg', 40, 42.5, 'Down to 40 kg (88.2 lb): under 8 reps after the last increase', 'Down to 40 kilograms, 88.2 pounds: under 8 reps after the last increase'],
    ['kg', 41, 43.5, 'Down to 40 kg (88.2 lb): under 8 reps after the last increase', 'Down to 40 kilograms, 88.2 pounds: under 8 reps after the last increase'],
  ])('back-off, %s, from %s: always names today\'s weight', async (unit, earlier, top, shown, said) => {
    train(sets('leg-press', earlier, [12, 12], unit));
    train(sets('leg-press', top, [7, 6], unit));
    await openDay();
    expect(line('leg-press')).toEqual({ shown, said });
  });

  it.each<ReadinessTier>(['caution', 'hold'])('a %s readiness result: last time\'s weight, and the hint says why', async (tier) => {
    readiness(tier);
    train(sets('leg-press', 100, [12, 12]));
    await openDay();
    expect(weightOf('leg-press')).toBe('100');
    expect(screen.getByTestId('hint-leg-press')).toHaveTextContent(copy['hint.startLight']);
    // A neutral "hold" glyph, never the upward arrow (QA nit after #221).
    expect(screen.getByTestId('hint-icon-leg-press', { includeHiddenElements: true })).toHaveTextContent('pause_circle');
    expect(screen.queryByText(/try 105/)).toBeNull();
    expect(loadDraft()!.holdIncrease).toBe(true);
  });

  it('a held session keeps holding after the readiness result changes (the draft decides)', async () => {
    readiness('caution');
    train(sets('leg-press', 100, [12, 12]));
    await openDay();
    await act(async () => screen.unmount());
    readiness('start');
    await openDay();
    expect(weightOf('leg-press')).toBe('100');
  });

  it('Resume: an existing draft keeps the weights it has', async () => {
    train(sets('leg-press', 100, [12, 12]));
    await openDay();
    const { suggested: _suggested, ...d } = loadDraft()!;
    await act(async () => screen.unmount());
    // A draft from before this change: last time's weight, no holdIncrease and no `suggested`.
    saveDraft({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: '100' } } });
    await openDay();
    expect(weightOf('leg-press')).toBe('100');
    // It didn't start at the suggestion, so the card keeps the "Next time" hint.
    expect(line('leg-press').shown).toBe('Next time: try 105 lb');
    // An increase keeps its upward arrow; only start light holds.
    expect(screen.getByTestId('hint-icon-leg-press', { includeHiddenElements: true })).toHaveTextContent('trending_up');
  });
});

/**
 * Everything a screen reader can say on the gym day: every accessibilityLabel, and the words of
 * any text with no labelled element around it (a label replaces its children's words).
 */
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

describe('spoken units: never "lb" or "kg" in what the screen reader says', () => {
  /** A mid-session day: done rows, rows still to do (their weight on the right), the open card with its hint, the cap note. */
  async function midSession(unit: WeightUnit) {
    // A lifter in kg uses a metric profile here: this checks words, not a second unit (lift.test.ts)
    useProfile.setState({ profile: unit === 'kg' ? ({ units: 'metric' } as never) : null });
    const w = unit === 'lb' ? 100 : 40;
    train([
      ...sets('leg-press', w, [12, 12], unit),
      ...sets('chest-press', w, [12, 12], unit),
      ...sets('seated-row', w, [10], unit),
      ...sets('lat-pulldown', w, [12], unit),
      ...sets('seated-leg-curl', w, [12], unit),
      ...sets('shoulder-press', w, [12], unit),
    ]);
    await openDay();
    const d = loadDraft()!;
    await act(async () => screen.unmount());
    const tick = (slot: keyof typeof d.exercises, all: boolean) => ({
      ...d.exercises[slot],
      sets: d.exercises[slot].sets.map((s) => ({ ...s, done: all || (!s.warmup && s.setIndex === 1) })),
    });
    saveDraft({ ...d, exercises: { ...d.exercises, 'leg-press': tick('leg-press', true), 'seated-row': tick('seated-row', false) } });
    await openDay();
    // The open card is chest press: its weight typed past the cap shows the note.
    await fireEvent.changeText(screen.getByTestId('weight-chest-press'), '99999');
  }

  it.each([
    ['lb', 'cover', COVER],
    ['kg', 'cover', COVER],
    ['lb', 'inner', INNER],
    ['kg', 'inner', INNER],
  ] as const)('%s on the %s', async (unit, _where, dims) => {
    setDims({ ...dims, fontScale: 1 });
    await midSession(unit);
    await act(async () => undefined);
    // On the cover the finished lifts are folded into one row (task QW): show them, so their rows'
    // labels are checked too (the fold row's own label is in what's said either way).
    const fold = screen.queryByTestId('fold-done');
    if (fold) await fireEvent.press(fold);
    expect(screen.getByTestId('weight-cap-chest-press')).toBeOnTheScreen();
    expect(screen.getByTestId('hint-chest-press')).toBeOnTheScreen();
    const said = spokenWords();
    // The labels it should have, in words.
    const word = unit === 'lb' ? 'pounds' : 'kilograms';
    expect(said).toEqual(expect.arrayContaining([
      `Chest press weight in ${word}`,
      `Chest press weight up ${unit === 'lb' ? 5 : 2.5} ${word}`,
      `Chest press weight down ${unit === 'lb' ? 5 : 2.5} ${word}`,
      `Weight · ${word}, stack`,
      // Today's starting weight, explained (chest press: 12 on every set last time).
      `Up ${unit === 'lb' ? 5 : 2.5} ${word} from last time: 12 on every set`,
    ]));
    // The rows with a set done (week 1: one set each) say their weight in words; a part-done row
    // is a Start now button (#217): "Start Seated row now. 1 of 1 · 100 pounds."
    for (const row of ['Leg press', 'Seated row']) expect(said.some((s) => s.includes(row) && s.includes(`1 of 1 · `) && s.includes(word))).toBe(true);
    expect(said.filter((s) => /\b(lb|kg)\b/.test(s))).toEqual([]);
    // The visible text is unchanged.
    expect(screen.getByTestId('last-chest-press')).toHaveTextContent(new RegExp(`Last time: ${unit === 'lb' ? 100 : 40} ${unit} × 12/12`));
    expect(screen.getAllByText(new RegExp(`\\b${unit}\\b`)).length).toBeGreaterThan(0);
  });
});
