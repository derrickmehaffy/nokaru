/**
 * Progress › "This week's sets" (P5, design 2026-12-02-p5-progress-sets §2): once in each layout;
 * the cover shows the top 6 and Show all (zeros included), unfolded shows all; tapping a bar lists
 * the exercises behind it; "What's typical?" holds the range; hidden in a week with no working
 * sets; copy with no targets.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import { lbToKg, type Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import HistoryRoute from '@/app/history/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { resetWaterSettingsForTests } from '@/features/water/settings';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { workoutSessions } from '@/features/gym/schema';
import { muscleCopy } from '@/features/progress/MuscleSets';
import { WIDE_BREAKPOINT } from '@/ui/navItems';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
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

const TZ = 'America/Los_Angeles';
const at = (hhmm: string, date = '2026-11-28') => Date.parse(`${date}T${hhmm}:00-08:00`);

// A fictional sample user, started at 140.4 lb on Nov 21.
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(145),
  goalWeightKg: lbToKg(102),
  startDate: '2026-07-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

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

async function renderProgress(tab = 'lifts') {
  await renderRouter(
    { _layout: Root, index: ProgressScreen, 'history/index': HistoryRoute, 'history/[date]': HistoryDayRoute },
    { initialUrl: '/' },
  );
  await screen.findByTestId('progress');
  await openTab(tab);
}

/** On the cover Progress shows one tab at a time (UX deep dive #10): open the one under test. */
async function openTab(tab: string) {
  const chip = screen.queryByTestId(`progress-chip-${tab}`);
  if (chip) await fireEvent.press(chip);
}


beforeEach(() => {
  setClock(() => at('08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
  resetWaterSettingsForTests();
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});


const set = (exerciseId: string, i = 0) => ({ exerciseId, swapId: null, setIndex: i, warmup: false, weight: 50, unit: 'kg', reps: 10, done: true, doneAt: null, hr: null });
let s = 0;
/** A finished gym session on `localDate` with `perLift` (2 by default) done sets of each exercise. */
function gymDay(localDate: string, ids: string[], perLift = 2) {
  db.insert(workoutSessions)
    .values({ clientId: `c0000000-0000-4000-8000-${String(++s).padStart(12, '0')}`, updatedAt: 'x', localDate, startedAt: `${localDate}T17:00:00.000Z`, endedAt: `${localDate}T18:00:00.000Z`, sequenceNo: s, planWeek: 2, sets: ids.flatMap((id) => Array.from({ length: perLift }, (_, i) => set(id, i))), cardio: [] } as never)
    .run();
}
const PLAN = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'];
const bars = () => screen.queryAllByTestId(/^muscle-bar-/).map((b) => b.props.testID.replace('muscle-bar-', ''));

describe("Progress › This week's sets", () => {
  it('hidden in a week with no working sets (last week does not count)', async () => {
    gymDay('2026-11-20', PLAN);
    await renderProgress();
    expect(screen.queryByTestId('muscle-sets')).toBeNull();
  });

  it('on the cover: once, the top 6 high to low, then Show all with the rest (zeros included)', async () => {
    gymDay('2026-11-23', PLAN); // Monday of this week (today is Sat 2026-11-28)
    gymDay('2026-11-25', PLAN);
    await renderProgress();
    expect(screen.getAllByTestId('muscle-sets')).toHaveLength(1);
    expect(bars()).toEqual(['back', 'chest', 'front_shoulders', 'rear_shoulders', 'biceps', 'triceps']);
    expect(screen.getByTestId('muscle-bar-back').props.accessibilityLabel).toBe('Back, 8 sets. Shows the exercises');
    await fireEvent.press(screen.getByTestId('muscle-sets-all'));
    // Zeros last, in the shared display order: the four groups added with the lift catalogue
    expect(bars()).toEqual([
      'back', 'chest', 'front_shoulders', 'rear_shoulders', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'inner_thighs',
      'lower_back', 'side_shoulders', 'forearms', 'calves',
    ]);
    expect(screen.getByTestId('muscle-bar-side_shoulders').props.accessibilityLabel).toBe('Side shoulders, 0 sets. Shows the exercises');
    expect(screen.getByTestId('muscle-bar-lower_back')).toHaveTextContent('Lower back', { exact: false });
    expect(screen.getByTestId('muscle-bar-glutes').props.accessibilityLabel).toBe('Glutes, 2 sets. Shows the exercises');
  });

  it('at 2.0 on the cover, a long new name and its count wrap instead of being cut', async () => {
    gymDay('2026-11-23', PLAN);
    setDims({ width: 360, fontScale: 2 });
    await renderProgress();
    await fireEvent.press(screen.getByTestId('muscle-sets-all'));
    type Node = { props: { style?: unknown; numberOfLines?: number; testID?: string }; parent: Node | null };
    for (const [id, name] of [['side_shoulders', 'Side shoulders'], ['lower_back', 'Lower back'], ['inner_thighs', 'Inner thighs']] as const) {
      const row = within(screen.getByTestId(`muscle-bar-${id}`));
      // The name and its count, and every box between them and the row: nothing cut or held to a height
      for (const text of [row.getByText(name), row.getByText(/^\d+(\.\d)? sets?$/)] as unknown as Node[]) {
        expect(text.props.numberOfLines).toBeUndefined();
        for (let n: Node | null = text; n && n.props.testID !== `muscle-bar-${id}`; n = n.parent) {
          const st = (StyleSheet.flatten(n.props.style as never) ?? {}) as { height?: unknown; maxHeight?: unknown; overflow?: unknown };
          expect({ height: st.height, maxHeight: st.maxHeight, overflow: st.overflow }).toEqual({ height: undefined, maxHeight: undefined, overflow: undefined });
        }
      }
    }
    expect(screen.getByTestId('muscle-bar-side_shoulders')).toHaveTextContent('Side shoulders', { exact: false });
  });

  it('a week of only core moves still shows the card, counted as "Core and other" (no bar for core)', async () => {
    gymDay('2026-11-23', ['dead-bug', 'crunch']);
    await renderProgress();
    expect(screen.getByTestId('muscle-sets')).toBeOnTheScreen();
    expect(screen.getByTestId('muscle-sets-rest')).toHaveTextContent('Core and other: 4 sets');
    expect(screen.queryByTestId('muscle-bar-core')).toBeNull();
  });

  it('only truly unmapped sets keep "no muscle map yet"; mixed with core, the row says "Core and other"', async () => {
    gymDay('2026-11-23', ['my-own-lift']);
    await renderProgress();
    expect(screen.getByTestId('muscle-sets-rest')).toHaveTextContent('Other exercises: 2 sets (no muscle map yet)');
    gymDay('2026-11-24', ['dead-bug']);
    expect(await screen.findByText('Core and other: 4 sets')).toBeOnTheScreen();
  });

  // QA 2 on #769: one set read "1 sets"
  it('one set reads "1 set" on the bar, its spoken label and the bottom row; half sets stay plural', async () => {
    gymDay('2026-11-23', ['chest-press', 'my-own-lift'], 1);
    await renderProgress();
    const chest = screen.getByTestId('muscle-bar-chest');
    expect(within(chest).getByText('1 set')).toBeOnTheScreen();
    expect(chest.props.accessibilityLabel).toBe('Chest, 1 set. Shows the exercises');
    expect(screen.getByTestId('muscle-bar-triceps').props.accessibilityLabel).toBe('Triceps, 0.5 sets. Shows the exercises');
    expect(screen.getByTestId('muscle-sets-rest')).toHaveTextContent('Other exercises: 1 set (no muscle map yet)');
    gymDay('2026-11-24', ['my-own-lift'], 1);
    expect(await screen.findByText('Other exercises: 2 sets (no muscle map yet)')).toBeOnTheScreen();
  });

  it('a single core set reads "Core and other: 1 set"', async () => {
    gymDay('2026-11-23', ['dead-bug'], 1);
    await renderProgress();
    expect(screen.getByTestId('muscle-sets-rest')).toHaveTextContent('Core and other: 1 set');
  });

  it('unfolded: once, every group', async () => {
    gymDay('2026-11-23', ['chest-press']);
    setDims({ width: WIDE_BREAKPOINT + 100 });
    await renderProgress();
    expect(screen.getAllByTestId('muscle-sets')).toHaveLength(1);
    expect(bars()).toHaveLength(14);
    expect(screen.queryByTestId('muscle-sets-all')).toBeNull();
    expect(screen.getByTestId('muscle-bar-quads').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('tapping a bar lists the exercises behind it, a secondary one at ½ per set', async () => {
    gymDay('2026-11-23', ['chest-press', 'shoulder-press']);
    await renderProgress();
    await fireEvent.press(screen.getByTestId('muscle-bar-chest'));
    expect(screen.getByTestId('muscle-exercises-chest')).toHaveTextContent(/Chest press 2 · .+ 1 \(½ per set\)/);
    expect(screen.getByTestId('muscle-bar-chest').props.accessibilityState).toMatchObject({ expanded: true });
  });

  it("What's typical? opens the info sheet: the 10-or-more range lives only there", async () => {
    gymDay('2026-11-23', ['chest-press']);
    await renderProgress();
    expect(screen.queryByText(/10 or more/)).toBeNull();
    await fireEvent.press(screen.getByTestId('muscle-sets-typical'));
    expect(await screen.findByText(/10 or more sets a week per muscle/)).toBeOnTheScreen();
  });

  // QA 2, #473: the sheet was drawn inside the card, so low on the cover it opened under the tab bar
  it.each([
    ['cover, font 1.0', 360, 1],
    ['cover, font 2.0', 360, 2],
    ['unfolded, font 1.0', WIDE_BREAKPOINT + 100, 1],
    ['unfolded, font 2.0', WIDE_BREAKPOINT + 100, 2],
  ])("%s: What's typical? opens at screen level, outside the card, and closes", async (_name, width, fontScale) => {
    setDims({ width, fontScale });
    gymDay('2026-11-23', ['chest-press']);
    await renderProgress();
    await fireEvent.press(screen.getByTestId('muscle-sets-typical'));
    const sheet = await screen.findByTestId('muscle-sets-sheet-panel');
    const inside = (node: { parent: unknown } | null, root: unknown): boolean => (node ? node === root || inside(node.parent as { parent: unknown } | null, root) : false);
    expect(inside(sheet as never, screen.getByTestId('muscle-sets'))).toBe(false);
    expect(screen.getByText(/10 or more sets a week per muscle/)).toBeOnTheScreen();
    expect(screen.getAllByTestId('muscle-sets-sheet-panel')).toHaveLength(1);
  });

  it('copy: no target, goal, minimum or judgement words; the range once', () => {
    const all = JSON.stringify(muscleCopy).toLowerCase();
    expect(all).not.toMatch(/target|goal|minimum|behind|too few|too low|deficit|\bred\b|green|should/);
    expect(all.match(/10 or more/g)).toHaveLength(1);
  });
});
