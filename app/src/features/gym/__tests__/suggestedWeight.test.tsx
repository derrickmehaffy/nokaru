/**
 * (c) On the gym day: a new session's weight field starts at the suggestion the card's hint shows,
 * with "Last time" and the hint kept on the card (why the number changed). A start-light readiness
 * result keeps last time's weight and says so in place of the increase. A resumed draft keeps its
 * weights. And the screen reader never hears "lb" or "kg": every spoken label says pounds or
 * kilograms (QA on #210), while the visible text is unchanged.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { WeightUnit } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy } from '../copy';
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
  it('12 on every set: last time + 5 lb, with "Last time" and the hint still on the card', async () => {
    train(sets('leg-press', 100, [12, 12]));
    await openDay();
    expect(weightOf('leg-press')).toBe('105');
    expect(screen.getByTestId('last-leg-press')).toHaveTextContent('Last time: 100 lb × 12/12');
    expect(screen.getByTestId('hint-leg-press')).toHaveTextContent('Next time: try 105 lb');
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
    expect(screen.getByTestId('hint-leg-press')).toHaveTextContent('Next time: try 42.5 kg');
  });

  it.each<ReadinessTier>(['caution', 'hold'])('a %s readiness result: last time\'s weight, and the hint says why', async (tier) => {
    readiness(tier);
    train(sets('leg-press', 100, [12, 12]));
    await openDay();
    expect(weightOf('leg-press')).toBe('100');
    expect(screen.getByTestId('hint-leg-press')).toHaveTextContent(copy['hint.startLight']);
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
    const d = loadDraft()!;
    await act(async () => screen.unmount());
    // A draft from before this change: last time's weight, no holdIncrease.
    saveDraft({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: '100' } } });
    await openDay();
    expect(weightOf('leg-press')).toBe('100');
    expect(screen.getByTestId('hint-leg-press')).toHaveTextContent('Next time: try 105 lb');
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
    expect(screen.getByTestId('weight-cap-chest-press')).toBeOnTheScreen();
    expect(screen.getByTestId('hint-chest-press')).toBeOnTheScreen();
    const said = spokenWords();
    // The labels it should have, in words.
    const word = unit === 'lb' ? 'pounds' : 'kilograms';
    expect(said).toEqual(expect.arrayContaining([
      `Chest press weight in ${word}`,
      `Chest press weight up ${unit === 'lb' ? 5 : 2.5} ${word}`,
      `Chest press weight down ${unit === 'lb' ? 5 : 2.5} ${word}`,
      `Weight · ${word}`,
    ]));
    // The done rows (week 1: one set each) say their weight in words.
    for (const row of ['Leg press', 'Seated row']) expect(said.some((s) => s.startsWith(`${row}, 1 of 1 · `) && s.includes(word))).toBe(true);
    expect(said.filter((s) => /\b(lb|kg)\b/.test(s))).toEqual([]);
    // The visible text is unchanged.
    expect(screen.getByTestId('last-chest-press')).toHaveTextContent(new RegExp(`Last time: ${unit === 'lb' ? 100 : 40} ${unit} × 12/12`));
    expect(screen.getAllByText(new RegExp(`\\b${unit}\\b`)).length).toBeGreaterThan(0);
  });
});
