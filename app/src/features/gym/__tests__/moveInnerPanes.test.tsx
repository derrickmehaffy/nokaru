/**
 * The Move tab on the inner screen (QA 2's audit: one column in the left two-thirds, the right third
 * empty). Two panes whenever the gym day's rule (paneLayout) gives two panes for the tab's width: the
 * plan on the left (the next session with Start, its gym, and the start-list entries), Recent
 * sessions on the right, each its own scroll ending above the navigation bar. The cover keeps its
 * one column, in the same order as before.
 *
 * Jest has no layout engine: the panes are checked through the tree (which pane holds what, which
 * scroll views are nested in which) and their styles.
 */
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { DbProvider } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { RAIL_WIDTH } from '@/ui/NavRail';
import { copy } from '../copy';
import { saveSession } from '../data';
import { DRAFT_KEY } from '../draft';
import { TRIP_KEY } from '../gymToday';
import { movePaneLayout } from '../MoveSummary';
import { paneLayout } from '../paneLayout';
import { READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { WorkoutSet } from '../schema';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));

const mockDims = { value: { width: 360, height: 840, scale: 3, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const T0 = Date.parse('2026-12-15T12:00:00.000Z');
const BOTTOM = 24;
const INNER = 752;
const INNER_LARGER = 564;
const COVER = 360;
const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

type El = ReturnType<typeof screen.getByTestId>;
const flat = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
const isInside = (el: El, ancestor: El) => {
  for (let p = el.parent; p; p = p.parent) if (p === ancestor) return true;
  return false;
};
/** The scroll views above an element (host ScrollViews: RCTScrollView). */
const scrollAncestors = (el: El) => {
  const out: El[] = [];
  for (let p = el.parent; p; p = p.parent) if (p.type === 'RCTScrollView') out.push(p as El);
  return out;
};

/** The order the Move entries appear in, depth first. */
const ORDERED = ['move-start', 'move-extra', 'move-break', 'start-workout', 'move-recent-row'];
function entryOrder(): string[] {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const node = n as { props?: { testID?: string }; children?: unknown };
    const id = node.props?.testID;
    if (id && ORDERED.includes(id) && out[out.length - 1] !== id) out.push(id);
    walk(node.children);
  };
  walk(screen.toJSON());
  return out;
}

let db: Db;
function Root() {
  return (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: mockDims.value.width, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: BOTTOM } }}>
      <ThemeProvider>
        <DbProvider db={db}>
          <SheetRoot>
            <Stack screenOptions={{ headerShown: false }} />
          </SheetRoot>
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const routes = { _layout: Root, '(tabs)/_layout': TabsLayout, '(tabs)/move': Move };

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setClock(() => Date.now());
  db = createDb('memory');
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  for (const k of [DRAFT_KEY, TRIP_KEY, READINESS_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: true, notes: { disease: false, joint: false } });
  useAppConfig.setState({ activities: true });
  // Two sessions on earlier days: Recent sessions has rows, and the extra is offered today.
  for (const [n, day] of [
    [1, '2026-12-12'],
    [2, '2026-12-14'],
  ] as const) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-00000000000${n}`,
      localDate: day,
      startedAt: `${day}T10:00:00.000Z`,
      endedAt: `${day}T11:00:00.000Z`,
      sequenceNo: n,
      sets: [workingSet],
      cardio: [],
    });
  }
});

afterEach(() => {
  useAppConfig.setState({ activities: false });
  jest.useRealTimers();
});

async function openMove(width: number) {
  mockDims.value = { ...mockDims.value, width };
  await renderRouter(routes, { initialUrl: '/move' });
  expect(screen.getByTestId('move-summary')).toBeOnTheScreen();
}

describe('movePaneLayout: the gym day rule on the tab width', () => {
  it('takes the nav rail off on the inner screen, and nothing on the cover', () => {
    expect(movePaneLayout(INNER)).toEqual(paneLayout(INNER - RAIL_WIDTH));
    expect(movePaneLayout(INNER).wide).toBe(true);
    // "Larger" Display size: no rail under 600 dp, and the gym day's rule gives two panes.
    expect(movePaneLayout(INNER_LARGER)).toEqual(paneLayout(INNER_LARGER));
    expect(movePaneLayout(INNER_LARGER).wide).toBe(true);
    expect(movePaneLayout(COVER).wide).toBe(false);
    expect(movePaneLayout(540).wide).toBe(false);
  });

  it('600–643 dp: the rail shows from 600, so its 88 dp leave too little for two panes (QA 1 on #649)', () => {
    // 600 - 88 = 512 and 643 - 88 = 555, both under the 556 dp two panes need; 644 is the first that fits
    expect(movePaneLayout(600).wide).toBe(false);
    expect(movePaneLayout(643).wide).toBe(false);
    expect(movePaneLayout(644).wide).toBe(true);
  });
});

describe('the Move tab', () => {
  it.each([
    ['752 dp (inner, default Display size)', INNER],
    ['564 dp (inner, Display size Larger)', INNER_LARGER],
  ])('%s: two panes, the plan on the left and the sessions on the right', async (_n, width) => {
    await openMove(width);
    const panes = screen.getByTestId('move-panes');
    const plan = screen.getByTestId('move-plan-pane');
    const sessions = screen.getByTestId('move-sessions-pane');
    expect(isInside(plan, panes) && isInside(sessions, panes)).toBe(true);

    // The plan: the next session (Start, See the plan), its gym chip, and every start-list entry.
    for (const id of ['move-next', 'move-start', 'move-see-plan', 'move-extra', 'move-break', 'start-workout']) {
      expect(isInside(screen.getByTestId(id), plan)).toBe(true);
      expect(isInside(screen.getByTestId(id), sessions)).toBe(false);
    }
    expect(isInside(screen.getByText(copy['session.gym.none']), plan)).toBe(true);
    // The sessions: Recent sessions and its rows, newest first.
    expect(isInside(screen.getByText(copy['move.recent']), sessions)).toBe(true);
    const rows = screen.getAllByTestId('move-recent-row');
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(isInside(r, sessions)).toBe(true);
      expect(isInside(r, plan)).toBe(false);
    }
    expect(rows[0]).toHaveTextContent(/Full body · Week 1 · /);

    // The sessions pane is the gym day's list width for the tab's width; the plan takes the rest.
    expect(flat(sessions.props.style).width).toBe(movePaneLayout(width).listWidth);
    expect(flat(plan.props.style).flex).toBe(1);
  });

  it('inner: each pane scrolls on its own, and ends above the navigation bar', async () => {
    await openMove(INNER);
    const plan = screen.getByTestId('move-plan-pane');
    const sessions = screen.getByTestId('move-sessions-pane');
    // Two sibling scroll views: neither inside the other, and no outer scroll around both.
    expect(plan.type).toBe('RCTScrollView');
    expect(sessions.type).toBe('RCTScrollView');
    expect(isInside(plan, sessions) || isInside(sessions, plan)).toBe(false);
    expect(scrollAncestors(plan)).toHaveLength(0);
    expect(scrollAncestors(sessions)).toHaveLength(0);
    expect(scrollAncestors(screen.getByTestId('move-start'))).toEqual([plan]);
    expect(scrollAncestors(screen.getAllByTestId('move-recent-row')[0])).toEqual([sessions]);
    // Each pane's own bottom room: the bottom safe-area inset under its last item.
    for (const pane of [plan, sessions]) {
      expect(flat(pane.props.contentContainerStyle).paddingBottom).toBe(20 + BOTTOM);
    }
  });

  it('cover (360 dp): one column, one scroll; Start a workout above the history', async () => {
    await openMove(COVER);
    expect(screen.queryByTestId('move-panes')).toBeNull();
    expect(screen.queryByTestId('move-plan-pane')).toBeNull();
    expect(screen.queryByTestId('move-sessions-pane')).toBeNull();
    // The plan, its entries, Start a workout, then the history (UX deep dive #6: never under its heading).
    expect(entryOrder()).toEqual(['move-start', 'move-extra', 'move-break', 'start-workout', 'move-recent-row']);
    const scroll = scrollAncestors(screen.getByTestId('move-start'));
    expect(scroll).toHaveLength(1);
    expect(scrollAncestors(screen.getAllByTestId('move-recent-row')[0])).toEqual(scroll);
    expect(scrollAncestors(screen.getByTestId('start-workout'))).toEqual(scroll);
  });

  it('a window just under the two-pane width (540 dp): one column, as the gym day', async () => {
    await openMove(540);
    expect(screen.queryByTestId('move-panes')).toBeNull();
    expect(entryOrder()).toEqual(['move-start', 'move-extra', 'move-break', 'start-workout', 'move-recent-row']);
  });
});
