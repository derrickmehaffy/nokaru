/**
 * Task ONEPAGE: "One exercise at a time". A device setting (kv, on by default) under Settings › Gym.
 * On, and only in the cover's single column, the gym day's list is a page: the warm-up, the fold row
 * of done lifts, the open card, and one "Up next: {name} · {k} more" line under it. A tap on the line
 * shows every row for this visit. Skipped and pending rows are hidden while paging; the finisher
 * shows once no other lift is left. The inner two panes are unchanged. Busy, Do later, Start now,
 * the advance after a rest, End workout (from the top bar while paging) and Discard all work as before.
 *
 * Positions are checked through what decides them (quickWins.test.tsx's placement style).
 */
import { Alert, PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { OnePageRow } from '@/features/settings/OnePageRow';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ICON_FAMILY } from '@/ui/Icon';
import { copy, fmt } from '../copy';
import { DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { ONE_PAGE_KEY, onePageOn, resetOnePageCache, setOnePage } from '../onePage';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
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

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
});

const wrap = (node: React.ReactElement) => {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>{node}</ThemeProvider>
    </SafeAreaProvider>
  );
};
const openDay = async () => render(wrap(<GymDayScreen db={db} />));

/** A draft edited before the day opens (the screen reads it from kv). */
async function withDraft(edit: (d: GymDraft) => GymDraft) {
  const view = await openDay();
  await act(async () => view.unmount());
  saveDraft(edit(loadDraft()!));
}
const allDone = (d: GymDraft, slot: keyof GymDraft['exercises']) => ({ ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true })) });

/** Ticks every set of the open `slot`, then skips the rest (the list advances). */
async function finish(slot: string) {
  for (const t of screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`))) await fireEvent.press(t);
  await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
}

const hidden = { includeHiddenElements: true } as const;
const openSlots = () => screen.queryAllByTestId(/^weight-row-/).map((el) => String(el.props.testID).replace('weight-row-', ''));
type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const contentOf = (testID: string) => (screen.getByTestId(testID).children as El[])[0];
const idsIn = (el: El) => (el.children as El[]).filter((c) => typeof c === 'object').map((c) => String(c.props.testID));
const listIds = () => idsIn(contentOf('gym-day-list'));
const FINISH_BLOCK = ['finish-save', 'discard', 'readiness-open'];
// While paging the list's end is right under the open card, so End workout isn't there (owner
// feedback 2026-12-07: it read as "finish this machine"); the top bar has it.
const PAGE_END = ['discard', 'readiness-open'];

const LAYOUT_KEYS = /^(position|top|bottom|left|right|inset|margin|padding|gap|rowGap|columnGap|flex|width|height|min|max|border.*Width|alignItems|alignSelf|alignContent|justifyContent|display|aspectRatio)/;
const layoutStyle = (el: El) => Object.fromEntries(Object.entries(flat(el)).filter(([k]) => LAYOUT_KEYS.test(k)));
const isAbsolute = (el: El) => flat(el).position === 'absolute';
const kind = (el: El) => (typeof el.type === 'string' ? el.type : 'composite');
const textOf = (el: El): string =>
  String(flat(el).fontFamily ?? '').startsWith(ICON_FAMILY) || el.props.numberOfLines === 1
    ? ''
    : ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
/** What decides where `testID` sits: each ancestor's layout and every in-flow element before it. */
function placement(testID: string) {
  const top = screen.getByTestId('gym-day');
  const levels: unknown[] = [];
  let el: El = screen.getByTestId(testID, hidden);
  let first = true;
  while (el !== top && el.parent) {
    const parent = el.parent as El;
    const siblings = (parent.children as (El | string)[]).filter((c): c is El => typeof c === 'object');
    const before = siblings.slice(0, siblings.indexOf(el)).filter((s) => !isAbsolute(s));
    levels.push({
      at: first ? 'target' : `${kind(el)}#${String(el.props.testID ?? '')}`,
      style: layoutStyle(el),
      before: before.map((s) => ({ kind: kind(s), id: s.props.testID, style: layoutStyle(s), text: textOf(s) })),
    });
    first = false;
    el = parent;
  }
  return levels;
}

const FULL_COVER = [
  'gym-strip',
  'warmup-card',
  'machine-leg-press',
  'machine-chest-press',
  'machine-seated-row',
  'machine-lat-pulldown',
  'machine-seated-leg-curl',
  'machine-shoulder-press',
  'finisher-card',
  ...FINISH_BLOCK,
];

describe('on by default', () => {
  it('with nothing stored the setting is on, and the cover pages', async () => {
    expect(Storage.getItemSync(ONE_PAGE_KEY)).toBeNull();
    expect(onePageOn()).toBe(true);
    await openDay();
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-leg-press', 'up-next', ...PAGE_END]);
  });

  it('turned off, the cover list is unchanged: every row, the finisher, no Up next line', async () => {
    setOnePage(false);
    expect(Storage.getItemSync(ONE_PAGE_KEY)).toBe('0');
    await openDay();
    expect(listIds()).toEqual(FULL_COVER);
    expect(screen.queryByTestId('up-next')).toBeNull();
  });
});

// These run with the real default, as users get it: nothing stored, so the setting is on. This
// file's beforeEach removes the key after jest.after-env.js pins it off for every other suite.
describe('on by default, at 360 dp (the cover)', () => {
  beforeEach(() => {
    expect(Storage.getItemSync(ONE_PAGE_KEY)).toBeNull();
    expect(onePageOn()).toBe(true);
  });

  it.each([1, 2])('at %s×: only the warm-up, the open card and the Up next line (then Discard)', async (fs) => {
    setDims({ fontScale: fs });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fs);
    await openDay();
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-leg-press', 'up-next', ...PAGE_END]);
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Chest press · 4 more', { exact: true });
    // One line at normal text (ellipsis); at large text it wraps at words.
    expect(screen.getByTestId('up-next-text').props.numberOfLines).toBe(fs > 1.3 ? undefined : 1);
    expect(flat(screen.getByTestId('up-next')).minHeight).toBe(56);
  });

  it('mid-session: the warm-up, the fold row, the open card and the Up next line; nothing else', async () => {
    await openDay();
    await finish('leg-press');
    await finish('chest-press');
    expect(openSlots()).toEqual(['seated-row']);
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'fold-done', 'machine-seated-row', 'up-next', ...PAGE_END]);
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('2 done · Leg press, Chest press', { exact: true });
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Lat pulldown · 2 more', { exact: true });
  });

  it('the core and stretch extra row hides with the finisher while paging; "Show all" shows it after the finisher (QA 1 on #624)', async () => {
    await render(wrap(<GymDayScreen db={db} onOpenExtra={jest.fn()} />));
    expect(screen.queryByTestId('extra-row')).toBeNull();
    expect(screen.queryByTestId('finisher-card')).toBeNull();
    await fireEvent.press(screen.getByTestId('up-next'));
    const ids = listIds();
    expect(ids).toContain('extra-row');
    expect(ids.indexOf('extra-row')).toBe(ids.indexOf('finisher-card') + 1);
  });

  it('a skipped lift and a moved (later) lift are hidden while paging; "Show all" shows them where they were', async () => {
    await withDraft((d) => ({
      ...d,
      order: ['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press', 'leg-press'],
      exercises: { ...d.exercises, 'lat-pulldown': { ...d.exercises['lat-pulldown'], skippedForSession: true } },
    }));
    await openDay();
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-chest-press', 'up-next', ...PAGE_END]);
    // The skipped lift isn't counted in what's left.
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Seated row · 3 more', { exact: true });
    await fireEvent.press(screen.getByTestId('up-next'));
    expect(listIds()).toEqual([
      'gym-strip',
      'warmup-card',
      'machine-chest-press',
      'up-next',
      'machine-seated-row',
      'skipped-lat-pulldown',
      'machine-seated-leg-curl',
      'machine-shoulder-press',
      'machine-leg-press',
      'finisher-card',
      ...FINISH_BLOCK,
    ]);
  });

  it('the last lift left: no Up next line, the finisher (and any skipped row) shows', async () => {
    await withDraft((d) => ({
      ...d,
      exercises: {
        ...d.exercises,
        'leg-press': allDone(d, 'leg-press'),
        'chest-press': allDone(d, 'chest-press'),
        'seated-row': allDone(d, 'seated-row'),
        'lat-pulldown': { ...d.exercises['lat-pulldown'], skippedForSession: true },
        'seated-leg-curl': allDone(d, 'seated-leg-curl'),
      },
    }));
    await openDay();
    expect(openSlots()).toEqual(['shoulder-press']);
    expect(screen.queryByTestId('up-next')).toBeNull();
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'skipped-lat-pulldown', 'fold-done', 'machine-shoulder-press', 'finisher-card', ...FINISH_BLOCK]);
  });

  it('Busy, do later and ⋯ › Do later move the page to the next card', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('busy-later-leg-press'));
    expect(openSlots()).toEqual(['chest-press']);
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-chest-press', 'up-next', ...PAGE_END]);
    // Leg press went to the end of the order: still counted, not shown.
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Seated row · 4 more', { exact: true });

    await fireEvent.press(screen.getByTestId('more-chest-press'));
    await fireEvent.press(screen.getByTestId('more-later-chest-press'));
    expect(openSlots()).toEqual(['seated-row']);
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-seated-row', 'up-next', ...PAGE_END]);
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Lat pulldown · 4 more', { exact: true });
  });

  it('a lift finishing: the rest keeps the card; when it ends the next card takes its place, with no jump', async () => {
    await openDay();
    await finish('leg-press');
    await finish('chest-press');
    const fold = placement('fold-done');
    const card = placement('machine-seated-row');
    const line = flat(screen.getByTestId('up-next'));
    for (const t of screen.getAllByTestId(/^toggle-seated-row-\d+$/)) await fireEvent.press(t);
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    // Resting: nothing above or around the card moves, and the line still names what's next.
    expect(placement('fold-done')).toEqual(fold);
    expect(placement('machine-seated-row')).toEqual(card);
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Lat pulldown · 2 more', { exact: true });
    await act(async () => {
      jest.advanceTimersByTime(91_000);
    });
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(openSlots()).toEqual(['lat-pulldown']);
    expect(placement('fold-done')).toEqual(fold);
    expect(placement('machine-lat-pulldown')).toEqual(card);
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Seated leg curl · 1 more', { exact: true });
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'fold-done', 'machine-lat-pulldown', 'up-next', ...PAGE_END]);
    // #158: the list still holds what's on screen, and the line is a direct child of its content.
    expect(screen.getByTestId('gym-day-list').props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    expect(screen.getByTestId('up-next').parent).toBe(contentOf('gym-day-list'));
    // The line follows the card (it sits under a different card now); its own box is unchanged.
    expect(flat(screen.getByTestId('up-next'))).toEqual(line);
  });

  it('"Show all" shows the full list (the card stays put), Start now works from it, and "Show one exercise" pages again', async () => {
    await openDay();
    const card = placement('machine-leg-press');
    await fireEvent.press(screen.getByTestId('up-next'));
    expect(listIds()).toEqual([...FULL_COVER.slice(0, 3), 'up-next', ...FULL_COVER.slice(3)]);
    expect(placement('machine-leg-press')).toEqual(card);
    expect(screen.getByTestId('up-next-text')).toHaveTextContent(copy['gym.showOne'], { exact: true });
    // Start now from the full list.
    await fireEvent.press(screen.getByTestId('row-shoulder-press'));
    expect(openSlots()).toEqual(['shoulder-press']);
    expect(loadDraft()!.startNow).toEqual({ slot: 'shoulder-press', exercise: 'shoulder-press' });
    // Still every row for this visit, until the line is tapped again.
    expect(screen.getByTestId('row-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('up-next'));
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-shoulder-press', 'up-next', ...PAGE_END]);
    // After it, the day's order: leg press.
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Leg press · 4 more', { exact: true });
  });

  it('End workout (in the top bar) and Discard stay reachable while paging (and the readiness link, swaps and the stop signs)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openDay();
    expect(screen.getByTestId('up-next')).toBeOnTheScreen();
    expect(screen.queryByTestId('finish-save')).toBeNull();
    await fireEvent.press(screen.getByTestId('end-workout'));
    // End workout asks in the app's own sheet (ConfirmSheet), not a stock alert; Keep going closes it.
    expect(within(screen.getByTestId('finish-confirm-panel')).getByText(fmt('lift.finish.confirm', { n: 6, setsWord: 'sets' }))).toBeOnTheScreen();
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.no'] }));
    expect(screen.queryByTestId('finish-confirm-panel')).toBeNull();
    await fireEvent.press(screen.getByTestId('discard'));
    // Discard asks in the app's own sheet, not a stock alert; Keep going closes it.
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText(copy['lift.discard.confirm'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('discard-keep'));
    expect(screen.getByTestId('readiness-open')).toBeOnTheScreen();
    expect(screen.getByTestId('stop-signs-row-open')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    expect(screen.getByTestId('swap-open-leg-press')).toBeOnTheScreen();
  });

  it('spoken as one label: what\'s next, how many after it, and what a tap does', async () => {
    await openDay();
    const line = screen.getByTestId('up-next');
    expect(line.props.accessibilityRole).toBe('button');
    expect(line.props.accessibilityLabel).toBe('Up next: Chest press, then 4 more. Show all exercises');
    expect(line.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(line);
    expect(screen.getByTestId('up-next').props.accessibilityLabel).toBe('Show one exercise');
    expect(screen.getByTestId('up-next').props.accessibilityState).toMatchObject({ expanded: true });
  });

  it('one lift after the open one: "Up next: Shoulder press", spoken without a count', async () => {
    await withDraft((d) => ({
      ...d,
      exercises: {
        ...d.exercises,
        'leg-press': allDone(d, 'leg-press'),
        'chest-press': allDone(d, 'chest-press'),
        'seated-row': allDone(d, 'seated-row'),
        'lat-pulldown': allDone(d, 'lat-pulldown'),
      },
    }));
    await openDay();
    expect(openSlots()).toEqual(['seated-leg-curl']);
    expect(screen.getByTestId('up-next-text')).toHaveTextContent('Up next: Shoulder press', { exact: true });
    expect(screen.getByTestId('up-next').props.accessibilityLabel).toBe('Up next: Shoulder press. Show all exercises');
  });
});

describe('the inner two panes', () => {
  it('are unchanged with it on', async () => {
    setDims({ ...INNER });
    const off = await openDay();
    const before = { list: listIds(), pane: idsIn(contentOf('gym-pane-scroll')) };
    await act(async () => off.unmount());
    setOnePage(true);
    await openDay();
    expect(screen.queryByTestId('up-next')).toBeNull();
    expect({ list: listIds(), pane: idsIn(contentOf('gym-pane-scroll')) }).toEqual(before);
    expect(before.list).toContain('machine-shoulder-press');
    expect(before.list).toContain('finisher-card');
  });
});

describe('the setting (Settings › Gym)', () => {
  it('a switch row, on by default; turning it off stores 0 and survives a re-read', async () => {
    await render(wrap(<OnePageRow />));
    const row = screen.getByTestId('one-page-row');
    expect(row.props.accessibilityRole).toBe('switch');
    expect(row.props.accessibilityLabel).toBe('One exercise at a time, On the folded screen, show just the current exercise');
    expect(row.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(row);
    expect(Storage.getItemSync(ONE_PAGE_KEY)).toBe('0');
    expect(screen.getByTestId('one-page-row').props.accessibilityState).toMatchObject({ checked: false });
    // A relaunch reads it back.
    resetOnePageCache();
    expect(onePageOn()).toBe(false);
    await fireEvent.press(screen.getByTestId('one-page-row'));
    expect(Storage.getItemSync(ONE_PAGE_KEY)).toBe('1');
    resetOnePageCache();
    expect(onePageOn()).toBe(true);
  });

  it('turned on mid-visit, the cover pages at once; off again, the full list is back', async () => {
    setOnePage(false);
    await openDay();
    expect(listIds()).toEqual(FULL_COVER);
    await act(async () => setOnePage(true));
    expect(listIds()).toEqual(['gym-strip', 'warmup-card', 'machine-leg-press', 'up-next', ...PAGE_END]);
    await act(async () => setOnePage(false));
    expect(listIds()).toEqual(FULL_COVER);
  });
});

describe('copy', () => {
  it('the new keys', () => {
    expect(copy['settings.onePage']).toBe('One exercise at a time');
    expect(copy['settings.onePage.sub']).toBe('On the folded screen, show just the current exercise');
    expect(fmt('gym.upNext', { name: 'Chest press', k: 3 })).toBe('Up next: Chest press · 3 more');
    expect(fmt('gym.upNext.last', { name: 'Chest press' })).toBe('Up next: Chest press');
    expect(fmt('gym.upNext.a11y', { name: 'Chest press', k: 3 })).toBe('Up next: Chest press, then 3 more. Show all exercises');
    expect(fmt('gym.upNext.last.a11y', { name: 'Chest press' })).toBe('Up next: Chest press. Show all exercises');
    expect(copy['gym.showOne']).toBe('Show one exercise');
  });
});
