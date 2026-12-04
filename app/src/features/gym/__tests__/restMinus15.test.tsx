/**
 * Task MINUS15: −15 s beside +30 s on the cover's opened (full) bar and the inner screen's dock; the
 * cover's one-row bar keeps +30 s and Skip only, so the next name stays readable (PM). It moves the rest's end 15 s sooner and reschedules "Rest done" to it, as +30 s
 * does; a cut that reaches or passes now ends the rest as when it runs out (the vibration, the
 * cancelled alert, the advance and the one row next time). Never an alert in the past.
 *
 * Jest has no layout engine: the one-row fit is checked through styles and props, as in
 * coverLayout.test.tsx, plus the widths read on the emulator (task-MINUS15 report).
 */
import { AppState, PixelRatio, StyleSheet, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { extendRest, newRest, shortenRest } from '../timer';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<{ scheduleNotificationAsync: jest.Mock; cancelScheduledNotificationAsync: jest.Mock }>(
  'expo-notifications',
);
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

/** When each "Rest done" was scheduled, and for when. */
let scheduled: { at: number; date: number }[] = [];
let appStateHandler: ((s: AppStateStatus) => void) | null = null;
let db: Db;

beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.removeItemSync('gym.restNotifId');
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  scheduled = [];
  let n = 0;
  notif.scheduleNotificationAsync.mockReset();
  notif.scheduleNotificationAsync.mockImplementation(async (req: { trigger: { date: Date } }) => {
    scheduled.push({ at: Date.now(), date: req.trigger.date.getTime() });
    return `id-${++n}`;
  });
  notif.cancelScheduledNotificationAsync.mockClear();
  appStateHandler = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler as (s: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  // A spy on an already spied method is the same spy: start each test at no calls.
  (Vibration.vibrate as jest.Mock).mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
});

async function openDay() {
  const m = mockDims.value;
  const metrics = {
    frame: { x: 0, y: 0, width: m.width, height: m.height },
    insets: { top: 24, left: 0, right: 0, bottom: 48 },
  };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

/** Tick leg press's Set 1: a 90 s rest starts, and "Rest done" is scheduled for its end (a warm-up's rest is shorter, warm-up ramp). */
async function startRest() {
  await openDay();
  await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
  await flush();
}

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const isInside = (el: El, ancestor: El) => {
  for (let p: El | null = el; p; p = p.parent as El | null) if (p === ancestor) return true;
  return false;
};
const textOf = (el: El): string =>
  ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
const left = () => screen.getByTestId('rest-remaining').props.children as string;

/**
 * The full bar's button rows, read from their styles the way flex wraps them: a button whose basis
 * is 100% has its own row, the rest share one. Each button's width is estimated high from its words:
 * Title type (Inter 600, 18 sp) is about 9 dp a character at 1× on the emulator ("Skip (hold)" is
 * about 93 dp), times the font scale, plus GymButton's 16 dp sides.
 */
const TITLE_CHAR_DP = 9;
function buttonRows(fontScale: number) {
  const row = screen.getByTestId('rest-buttons');
  const gap = flat(row).gap as number;
  const rows: { ids: string[]; width: number }[] = [];
  let cur: { ids: string[]; width: number } | null = null;
  for (const b of row.children as El[]) {
    const own = flat(b).flexBasis === '100%';
    const w = textOf(b).length * TITLE_CHAR_DP * fontScale + 32;
    if (own || !cur) {
      cur = { ids: [b.props.testID], width: w };
      rows.push(cur);
      if (own) cur = null;
    } else {
      cur.ids.push(b.props.testID);
      cur.width += gap + w;
    }
  }
  return rows;
}

/** −15 s as a user reaches it on the cover: open the bar from its one row first (PM). */
async function pressSub() {
  if (!screen.queryByTestId('rest-sub')) await fireEvent.press(screen.getByTestId('rest-expand'));
  await fireEvent.press(screen.getByTestId('rest-sub'));
}

describe('shortenRest', () => {
  it('moves the end 15 s sooner and keeps the start, as +30 s keeps it', () => {
    const r = newRest(0, 'x');
    const s = shortenRest(r, 10_000, 15);
    expect(s.endAt).toBe(75_000);
    expect(s.durationMs).toBe(75_000);
    expect(s.endAt - s.durationMs).toBe(r.endAt - r.durationMs);
    const e = extendRest(r, 10_000, 30);
    expect(e.endAt - e.durationMs).toBe(r.endAt - r.durationMs);
  });

  it('never ends before now: a cut past the end ends the rest now, its start still kept', () => {
    const r = newRest(0, 'x');
    const s = shortenRest(r, 80_000, 15);
    expect(s.endAt).toBe(80_000);
    expect(s.durationMs).toBe(80_000);
    expect(s.endAt - s.durationMs).toBe(0);
  });
});

describe('−15 s on the gym day', () => {
  it('takes 15 s off the rest and reschedules "Rest done" to the new end, as +30 s does', async () => {
    await startRest();
    expect(left()).toBe('1:30');
    expect(scheduled).toEqual([{ at: T, date: T + 90_000 }]);

    await advance(10_000);
    await pressSub();
    await flush();
    expect(left()).toBe('1:05');
    expect(loadDraft()?.rest?.endAt).toBe(T + 75_000);
    // The old one is cancelled and one is scheduled for the new end.
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('id-1');
    expect(scheduled.at(-1)).toEqual({ at: T + 10_000, date: T + 75_000 });
    expect(Storage.getItemSync('gym.restNotifId')).toBe('id-2');

    // +30 s does the same the other way (the pattern mirrored).
    await fireEvent.press(screen.getByTestId('rest-add'));
    await flush();
    expect(left()).toBe('1:35');
    expect(scheduled.at(-1)).toEqual({ at: T + 10_000, date: T + 105_000 });

    // The live region says the new time and length, as after +30 s.
    await pressSub();
    await flush();
    // The opened bar is a live region as a whole, as after +30 s; the one row's countdown is one too.
    expect(screen.getByTestId('rest-panel').props.accessibilityLiveRegion).toBe('polite');
    await fireEvent.press(screen.getByTestId('rest-remaining'));
    const remaining = screen.getByTestId('rest-remaining');
    expect(remaining.props.accessibilityLiveRegion).toBe('polite');
    expect(remaining.props.accessibilityLabel).toMatch(/^Rest, 1:20 left of 1:30\. Next: /);
    expect(scheduled.at(-1)?.date).toBe(T + 90_000);

    // It ends at the new end, on the screen's own timeout.
    await advance(79_000);
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    await advance(1_500);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
  });

  // What a rest's end leaves behind (the vibration, the list's advance, the draft), read after a
  // natural end and after a cut past the end: the same.
  const endState = () => ({
    vibrate: [...(Vibration.vibrate as jest.Mock).mock.calls],
    now: textOf(screen.getByTestId('gym-now')),
    open: screen.queryByTestId('weight-leg-press') !== null,
    panel: screen.queryByTestId('rest-panel'),
    rest: loadDraft()?.rest,
  });
  const ENDED = {
    vibrate: [[[0, 400, 200, 400]]],
    // Set 1 was ticked (startRest): leg press's one working set is done, so the day moves on to the
    // chest press (its warm-up left unticked never holds the lift; QA 2's audit).
    now: 'Chest press · Set 1 of 1',
    open: false,
    panel: null,
    rest: null,
  };

  it('a natural end (for comparison): the vibration, the advance, the alert cancelled', async () => {
    await startRest();
    await advance(91_000);
    expect(endState()).toEqual(ENDED);
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('id-1');
  });

  it('a cut past the end ends the rest as when it runs out: the vibration, the advance, the alert cancelled', async () => {
    await startRest();
    await advance(80_000);
    expect(left()).toBe('0:10');
    const before = scheduled.length;
    notif.cancelScheduledNotificationAsync.mockClear();
    await pressSub();
    await flush();
    expect(endState()).toEqual(ENDED);
    // The pending "Rest done" is cancelled and nothing is scheduled for a time already past.
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith(`id-${before}`);
    expect(scheduled.length).toBe(before);
    // Nothing else fires later (no second vibration).
    await advance(30_000);
    expect(Vibration.vibrate).toHaveBeenCalledTimes(1);
  });

  it('exactly at the end (15 s left) ends it too', async () => {
    await startRest();
    await advance(75_000);
    const before = scheduled.length;
    await pressSub();
    await flush();
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(Vibration.vibrate).toHaveBeenCalledTimes(1);
    expect(scheduled.length).toBe(before);
  });

  it('"Rest done" is never scheduled in the past, whatever the taps', async () => {
    await startRest();
    for (const [wait, id] of [
      [20_000, 'rest-sub'],
      [5_000, 'rest-add'],
      [30_000, 'rest-sub'],
      [1_000, 'rest-sub'],
      [10_000, 'rest-sub'],
    ] as const) {
      await advance(wait);
      if (!screen.queryByTestId('rest-panel')) break;
      if (id === 'rest-sub') await pressSub();
      else await fireEvent.press(screen.getByTestId(id));
      await flush();
    }
    // The last cut went past the end: the rest is over.
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    // The start, then −15 s, +30 s, −15 s, −15 s; the last cut ended it and scheduled nothing.
    expect(scheduled.length).toBe(5);
    for (const s of scheduled) expect(s.date).toBeGreaterThan(s.at);
    // Backgrounded mid-rest: the reschedule is for the shortened end, still in the future.
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await flush();
    await pressSub();
    await flush();
    await act(async () => appStateHandler?.('background'));
    await flush();
    const last = scheduled.at(-1)!;
    expect(last.date).toBe(loadDraft()!.rest!.endAt);
    expect(last.date).toBeGreaterThan(last.at);
  });

  it('the cardio timers are untouched by −15 s, as by +30 s', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    const warmup = loadDraft()!.warmup;
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await pressSub();
    await fireEvent.press(screen.getByTestId('rest-add'));
    expect(loadDraft()!.warmup).toEqual(warmup);
  });
});

describe.each([
  ['1×', 1],
  ['2×', 2],
] as const)('cover 360 at %s', (_n, fontScale) => {
  beforeEach(() => setDims({ ...COVER, fontScale }));

  it('the one-row bar: +30 s and Skip only (no −15 s), 48 × 48 with their 10 dp sides, the name the only thing that shrinks', async () => {
    await startRest();
    const buttons = screen.getByTestId('rest-buttons');
    const ids = ['rest-add', 'rest-skip'];
    // PM: −15 s only once the bar is opened, so "Next: {name}" stays readable on the one row.
    expect((buttons.children as El[]).map((c) => c.props.testID)).toEqual(ids);
    expect(screen.queryByTestId('rest-sub')).toBeNull();
    expect(screen.queryByLabelText(copy['rest.bar.sub.a11y'])).toBeNull();
    for (const id of ids) {
      const s = flat(screen.getByTestId(id));
      expect(s.minHeight).toBeGreaterThanOrEqual(48);
      expect(s.minWidth).toBeGreaterThanOrEqual(48);
      // The compact buttons' own padding again (task COVER), not MINUS15's tighter 6.
      expect(s.paddingHorizontal).toBe(10);
    }
    // The buttons never shrink; the words do, and of the words only the name (one line, an ellipsis).
    expect(flat(buttons).flexShrink).toBe(0);
    const expand = screen.getByTestId('rest-expand');
    const next = screen.getByTestId('rest-next');
    expect(next.props.numberOfLines).toBe(1);
    expect(flat(next).flexShrink).toBe(1);
    if (fontScale === 1) {
      // One row at 1×: the words share it with the buttons.
      expect(flat(expand).flexBasis).toBe(0);
      expect(flat(expand).flexShrink).toBe(1);
      expect(flat(expand).width).toBeUndefined();
    } else expect(flat(expand).width).toBe('100%');
  });

  it("a second tap where the row's words were closes the full bar; −15 s is on the full bar's top row", async () => {
    await startRest();
    await fireEvent.press(screen.getByTestId('rest-expand'));
    const panel = screen.getByTestId('rest-panel');
    const kids = (panel.children as El[]).filter((c) => typeof c === 'object');
    for (const id of ['rest-sub', 'rest-add', 'rest-skip']) expect(isInside(screen.getByTestId(id), kids[0])).toBe(true);
    expect(isInside(screen.getByTestId('rest-meta'), kids[kids.length - 1])).toBe(true);
    expect(flat(screen.getByTestId('rest-buttons')).width).toBe('100%');
    // −15 s here keeps the full bar open (the rest's start is kept) and takes the time off.
    await pressSub();
    expect(flat(screen.getByTestId('rest-remaining')).fontSize).toBe(88);
    expect(left()).toBe('1:15');
    // The same spot as the row's words: the time. It closes the bar; the rest is unchanged.
    await fireEvent.press(screen.getByTestId('rest-remaining'));
    expect(screen.getByTestId('rest-expand')).toBeOnTheScreen();
    expect(left()).toBe('1:15');
  });

  it('a cut that ends the rest from the full bar shows the one row next time', async () => {
    await startRest();
    await fireEvent.press(screen.getByTestId('rest-expand'));
    await advance(80_000);
    await pressSub();
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    expect(screen.getByTestId('rest-expand')).toBeOnTheScreen();
  });

  it('the spoken labels: "Add 30 seconds to the rest" on both bars, "Take 15 seconds off the rest" on the opened one', async () => {
    await startRest();
    // The one row: +30 s says what it does.
    const addRow = screen.getByTestId('rest-add');
    expect(addRow.props.accessibilityLabel).toBe('Add 30 seconds to the rest');
    expect(addRow).toHaveTextContent('+30 s');
    expect(screen.getByLabelText('Add 30 seconds to the rest')).toBe(addRow);
    await fireEvent.press(screen.getByTestId('rest-expand'));
    const sub = screen.getByTestId('rest-sub');
    expect(sub.props.accessibilityLabel).toBe('Take 15 seconds off the rest');
    expect(sub.props.accessibilityRole).toBe('button');
    expect(sub).toHaveTextContent(copy['rest.bar.sub']);
    expect(copy['rest.bar.sub']).toBe('−15 s');
    expect(screen.getByLabelText('Take 15 seconds off the rest')).toBe(sub);
    expect(screen.getByTestId('rest-add').props.accessibilityLabel).toBe('Add 30 seconds to the rest');
    expect(screen.getByTestId('rest-add')).toHaveTextContent('+30 s');
    // Skip keeps its own.
    expect(screen.getByTestId('rest-skip').props.accessibilityLabel).toBe('Skip rest. Press and hold.');
  });

  it("the opened bar's buttons stay inside the card: one row at 1×, Skip (hold) on its own row at large text (QA)", async () => {
    await startRest();
    await fireEvent.press(screen.getByTestId('rest-expand'));
    const row = screen.getByTestId('rest-buttons');
    expect(flat(row).flexWrap).toBe('wrap');
    expect(flat(row).width).toBe('100%');
    // The card's inner width on the 360 dp cover: its 16 dp margins, 1 dp border and 12 dp sides.
    const inner = 360 - 2 * 16 - 2 - 2 * 12;
    const rows = buttonRows(fontScale);
    if (fontScale === 1) expect(rows.map((r) => r.ids)).toEqual([['rest-sub', 'rest-add', 'rest-skip']]);
    else expect(rows.map((r) => r.ids)).toEqual([['rest-sub', 'rest-add'], ['rest-skip']]);
    for (const r of rows) expect(r.width).toBeLessThanOrEqual(inner);
    for (const id of ['rest-sub', 'rest-add', 'rest-skip']) {
      const b = flat(screen.getByTestId(id));
      expect(b.minHeight).toBeGreaterThanOrEqual(48);
      expect(b.minWidth).toBeGreaterThanOrEqual(48);
    }
    // Skip still needs the hold, on its own row too.
    expect(screen.getByTestId('rest-skip').props.onPress).toBeUndefined();
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(screen.queryByTestId('rest-panel')).toBeNull();
  });

  it('the opened bar keeps its buttons above the time and words, at any size: a second tap never lands on one', async () => {
    await startRest();
    await fireEvent.press(screen.getByTestId('rest-expand'));
    const panel = screen.getByTestId('rest-panel');
    const kids = (panel.children as El[]).filter((c) => typeof c === 'object');
    // Every button row is inside the first child; the time and the words come after it, at the bottom.
    expect(kids[0].props.testID).toBe('rest-buttons');
    expect(isInside(screen.getByTestId('rest-remaining'), kids[0])).toBe(false);
    expect(isInside(screen.getByTestId('rest-meta'), kids[kids.length - 1])).toBe(true);
    await fireEvent.press(screen.getByTestId('rest-remaining'));
    expect(screen.getByTestId('rest-expand')).toBeOnTheScreen();
    expect(left()).toBe('1:30');
  });
});

describe.each([
  ['1×', 1],
  ['2×', 2],
] as const)('the inner screen at 752 dp, %s', (_n, fontScale) => {
  beforeEach(() => setDims({ ...INNER, fontScale }));

  it("the pane's dock has −15 s beside +30 s, 56 dp gym targets, and −15 s works there", async () => {
    await startRest();
    const footer = screen.getByTestId('gym-pane-footer');
    const bar = within(footer).getByTestId('rest-panel');
    const sub = within(bar).getByTestId('rest-sub');
    const add = within(bar).getByTestId('rest-add');
    expect((within(bar).getByTestId('rest-buttons').children as El[]).map((c) => c.props.testID)).toEqual([
      'rest-sub',
      'rest-add',
      'rest-skip',
    ]);
    for (const b of [sub, add]) {
      expect(flat(b).minHeight).toBeGreaterThanOrEqual(56);
      expect(flat(b).minWidth).toBeGreaterThanOrEqual(56);
    }
    expect(sub.props.accessibilityLabel).toBe('Take 15 seconds off the rest');
    expect(sub).toHaveTextContent('−15 s');
    expect(add.props.accessibilityLabel).toBe('Add 30 seconds to the rest');
    await fireEvent.press(sub);
    expect(left()).toBe('1:15');
  });
  it("the dock's buttons wrap too, within the card pane; Skip (hold) on its own row at large text", async () => {
    await startRest();
    const row = within(screen.getByTestId('gym-pane-footer')).getByTestId('rest-buttons');
    expect(flat(row).flexWrap).toBe('wrap');
    // The card pane at 752 dp (752 − 36 − the 300 dp list), less the bar's border and sides.
    const inner = 752 - 36 - 300 - 2 - 2 * 12;
    const rows = buttonRows(fontScale);
    if (fontScale === 1) expect(rows).toHaveLength(1);
    else expect(rows.map((r) => r.ids)).toEqual([['rest-sub', 'rest-add'], ['rest-skip']]);
    for (const r of rows) expect(r.width).toBeLessThanOrEqual(inner);
  });
});
