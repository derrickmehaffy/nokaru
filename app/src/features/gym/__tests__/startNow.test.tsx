/**
 * Start now and "Busy, do later" (owner feedback on 1.2.1: machines were busy, so he skipped
 * around). A tap on the row of an exercise with a set left makes it the current one: it opens,
 * the rest bar's "Next" and the advance after a rest follow it, and once it's finished the day's
 * order (currentSlot) is current again. The choice is device-only (the draft, never the session
 * sent), survives a fold and a relaunch, and goes with the draft on save or discard.
 */
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { lastWeights, listSessions, nearestLast } from '../data';
import {
  activeSlot,
  createDraft,
  currentSlot,
  doLater,
  DRAFT_KEY,
  dropStaleStartNow,
  loadDraft,
  nextLabelAfter,
  nextSlotAfter,
  startedNow,
  startNow,
  toSessionInput,
  upgradeDraft,
  type GymDraft,
} from '../draft';
import { GymDayScreen, hintCopyKey, hintFor } from '../GymDayScreen';
import type { SlotId } from '../library';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { formatWeight } from '../plan';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { skipForSession, swapOptions, swapTo } from '../swap';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

// A reactive stand-in for useWindowDimensions: the width (a fold) changes mid-test.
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
const SLOT_IDS = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'];
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const hidden = { includeHiddenElements: true };

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  // The one-time on-time alerts ask would cover the day (a sheet) on a first rest.
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
});

function tree() {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const openDay = async () => render(tree());

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

/** The exercise whose card is open (it renders the weight field), in one column or the pane. */
const openSlots = () => SLOT_IDS.filter((s) => screen.queryByTestId(`weight-${s}`) !== null);
const restNext = () => screen.getByTestId('rest-panel');
/** Ticks every set of the open card not yet done (each tick starts or restarts a rest). */
async function finishOpen(slot: string) {
  for (const t of screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`))) {
    if (!t.props.accessibilityState?.checked) await fireEvent.press(t);
  }
}
const skipRest = async () => fireEvent(screen.getByTestId('rest-skip'), 'longPress');

const fresh = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000aa', sequenceNo: 1, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
const finish = (d: GymDraft, slot: SlotId): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true })) } },
});
const tickFirst = (d: GymDraft, slot: SlotId): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s, i) => (i === 0 ? { ...s, done: true } : s)) } },
});

describe('Start now: the pure rules (draft.ts)', () => {
  it('the chosen exercise is current until it is finished, then the day\'s order is', () => {
    const d = startNow(fresh(), 'seated-row');
    expect(currentSlot(d)).toBe('leg-press');
    expect(activeSlot(d)).toBe('seated-row');
    // "Next" after a set of another card (an optional set on a done one) is the chosen exercise.
    expect(nextSlotAfter(d, 'chest-press', 1)).toBe('seated-row');
    // After its own set it stays while it has a set to do.
    const one = tickFirst(d, 'seated-row');
    expect(nextSlotAfter(one, 'seated-row', 2)).toBe('seated-row');
    // Finished: back to the day's order (leg press, skipped over), not the slot after it.
    const done = finish(d, 'seated-row');
    expect(startedNow(done)).toBeNull();
    expect(activeSlot(done)).toBe('leg-press');
    expect(nextSlotAfter(done, 'seated-row', 2)).toBe('leg-press');
    expect(nextLabelAfter(done, 'seated-row', 2)).toBe('Leg press');
    expect(dropStaleStartNow(done).startNow).toBeUndefined();
    expect(dropStaleStartNow(one)).toBe(one);
  });

  it('only an exercise with a required set left can be started', () => {
    const d = finish(fresh(), 'chest-press');
    expect(startNow(d, 'chest-press')).toBe(d);
    const skipped = skipForSession(fresh(), 'lat-pulldown');
    expect(startNow(skipped, 'lat-pulldown')).toBe(skipped);
  });

  it('a choice that was put off, skipped or swapped falls back to the day\'s order, with nothing stale', () => {
    const d = startNow(fresh(), 'seated-row');
    // Do later: the choice goes with it, and the reorder is Do later's own.
    const later = doLater(d, 'seated-row');
    expect(later.startNow).toBeUndefined();
    expect(later.order).toEqual(doLater(fresh(), 'seated-row').order);
    expect(activeSlot(later)).toBe('leg-press');
    // Skipped for this session: not current, and "Next" after it doesn't name it.
    const skipped = skipForSession(d, 'seated-row');
    expect(startedNow(skipped)).toBeNull();
    expect(activeSlot(skipped)).toBe('leg-press');
    expect(nextSlotAfter(skipped, 'leg-press', 0)).toBe('leg-press');
    expect(dropStaleStartNow(skipped).startNow).toBeUndefined();
    // Swapped to another variant: the choice named the other exercise, so it no longer holds.
    const other = swapOptions(d, 'seated-row').find((x) => x.id !== 'seated-row')!;
    const swapped = swapTo(d, 'seated-row', other.id);
    expect(swapped.exercises['seated-row'].exercise).toBe(other.id);
    expect(startedNow(swapped)).toBeNull();
    expect(activeSlot(swapped)).toBe('leg-press');
    expect(nextSlotAfter(swapped, 'leg-press', 0)).toBe('leg-press');
  });

  it('the logged-set lock still holds: a started exercise with a set done can\'t be swapped', () => {
    const other = swapOptions(fresh(), 'seated-row').find((x) => x.id !== 'seated-row')!;
    const d = tickFirst(startNow(fresh(), 'seated-row'), 'seated-row');
    expect(swapTo(d, 'seated-row', other.id)).toBe(d);
    expect(activeSlot(d)).toBe('seated-row');
  });

  it('is device-only: never in the session sent, kept by a stored draft read back, dropped when malformed', () => {
    const d = startNow(fresh(), 'seated-row');
    const sent = toSessionInput(d, T);
    expect(JSON.stringify(sent)).not.toMatch(/startNow/);
    expect(sent).toEqual(toSessionInput(fresh(), T));
    expect(upgradeDraft(JSON.parse(JSON.stringify(d)))?.startNow).toEqual({ slot: 'seated-row', exercise: 'seated-row' });
    expect(upgradeDraft({ ...JSON.parse(JSON.stringify(d)), startNow: { slot: 'nope', exercise: 1 } })).not.toHaveProperty('startNow');
  });
});

describe('Start now on the gym day', () => {
  it('a row tap on the 3rd exercise makes it current; "Next" and the advance follow it; finished, the order returns', async () => {
    await openDay();
    expect(openSlots()).toEqual(['leg-press']);
    const row = screen.getByTestId('row-seated-row');
    expect(row.props.accessibilityLabel).toBe(fmt('lift.row.start.a11y', { machine: 'Seated row', status: '1 set' }));
    expect(within(row).getByText(copy['lift.row.start'])).toBeOnTheScreen();
    await fireEvent.press(row);
    expect(openSlots()).toEqual(['seated-row']);
    expect(screen.getByTestId('row-leg-press')).toBeOnTheScreen();
    expect(loadDraft()!.startNow).toEqual({ slot: 'seated-row', exercise: 'seated-row' });
    // Its title says it's current; leg press's row is Start now too.
    expect(screen.getByTestId('name-seated-row').props.accessibilityLabel).toBe(fmt('lift.card.current.a11y', { machine: 'Seated row' }));
    expect(screen.getByTestId('row-leg-press').props.accessibilityLabel).toBe(
      fmt('lift.row.start.a11y', { machine: 'Leg press', status: '1 set' }),
    );

    // A set, a rest: "Next" is seated row again (a set left), and the rest ending stays on it.
    await fireEvent.press(screen.getByTestId('toggle-seated-row-0'));
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: 'Seated row' }), { exact: false });
    await advance(91_000);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(openSlots()).toEqual(['seated-row']);

    // Its last set: "Next" is the day's order (leg press, skipped over), and the advance goes there.
    await finishOpen('seated-row');
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: 'Leg press' }), { exact: false });
    expect(openSlots()).toEqual(['seated-row']);
    await skipRest();
    expect(openSlots()).toEqual(['leg-press']);
    expect(loadDraft()!.startNow).toBeUndefined();
  });

  it('Start now during a rest renames "Next" at once, and the rest ending opens the chosen exercise', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: 'Leg press' }), { exact: false });
    await fireEvent.press(screen.getByTestId('row-lat-pulldown'));
    expect(openSlots()).toEqual(['lat-pulldown']);
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: 'Lat pulldown' }), { exact: false });
    expect(loadDraft()!.rest!.nextLabel).toBe('Lat pulldown');
    await advance(91_000);
    expect(openSlots()).toEqual(['lat-pulldown']);
  });

  it('the choice survives a fold, an unfold and a relaunch (a fresh read of the stored draft)', async () => {
    const first = await openDay();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await fireEvent.press(screen.getByTestId('toggle-seated-row-0'));
    await skipRest();
    // Unfold and fold: the route doesn't remount; the open card follows the choice both ways.
    await act(async () => setDims({ ...INNER }));
    expect(screen.getByTestId('pane-machine-seated-row')).toBeOnTheScreen();
    await act(async () => setDims({ ...COVER }));
    expect(openSlots()).toEqual(['seated-row']);
    // Relaunch: the component state is gone; only the stored draft is read.
    await first.unmount();
    expect(loadDraft()!.startNow).toEqual({ slot: 'seated-row', exercise: 'seated-row' });
    await openDay();
    expect(openSlots()).toEqual(['seated-row']);
    expect(screen.getByTestId('name-seated-row').props.accessibilityLabel).toBe(fmt('lift.card.current.a11y', { machine: 'Seated row' }));
    // And it still drives the next rest's "Next".
    await fireEvent.press(screen.getByTestId('toggle-seated-row-1'));
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: 'Leg press' }), { exact: false });
  });

  it('saving clears the choice with the draft; the next session starts in the day\'s order', async () => {
    const first = await openDay();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await finishOpen('seated-row');
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: Finish in the app's own sheet (ConfirmSheet)
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
    expect(screen.getByTestId('gym-summary')).toBeOnTheScreen();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    await first.unmount();
    await openDay();
    expect(loadDraft()!.startNow).toBeUndefined();
    expect(loadDraft()!.sequenceNo).toBe(2);
    expect(openSlots()).toEqual(['leg-press']);
  });

  it('discarding clears the choice with the draft', async () => {
    const first = await openDay();
    await fireEvent.press(screen.getByTestId('row-chest-press'));
    expect(loadDraft()!.startNow?.slot).toBe('chest-press');
    await fireEvent.press(screen.getByTestId('discard'));
    // The sheet's Discard is press and hold (Hold to finish's pattern): a full hold, then release.
    await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
    await fireEvent(screen.getByTestId('discard-yes'), 'longPress');
    await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    await first.unmount();
    await openDay();
    expect(loadDraft()!.startNow).toBeUndefined();
    expect(openSlots()).toEqual(['leg-press']);
  });

  it('a done row still only opens (for the optional set): it is not Start now, and current stays', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('row-chest-press'));
    await finishOpen('chest-press');
    await skipRest();
    expect(openSlots()).toEqual(['leg-press']);
    // On the cover the finished lift is folded into one row (task QW): show it.
    await fireEvent.press(screen.getByTestId('fold-done'));
    const done = screen.getByTestId('row-chest-press');
    expect(done.props.accessibilityLabel).toMatch(/Tap to open\.$/);
    expect(screen.queryByTestId('row-start-chest-press', hidden)).toBeNull();
    await fireEvent.press(done);
    expect(openSlots()).toEqual(['chest-press']);
    expect(loadDraft()!.startNow).toBeUndefined();
    // Current is still the day's order: its card title isn't marked current.
    expect(screen.getByTestId('name-chest-press').props.accessibilityLabel).toBe('Chest press');
  });

  it('after Start now the newly current card\'s title takes the screen reader\'s focus', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
    await openDay();
    await advance(500);
    focus.mockClear();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await advance(150);
    expect(focus).toHaveBeenCalledTimes(1);
    const [target, kind] = focus.mock.calls[0];
    expect(kind).toBe('focus');
    expect((target as unknown as { props: { testID?: string } }).props.testID).toBe('name-seated-row');
  });
});

describe('the Start now cue at large text', () => {
  it('at 200% the row keeps its play icon and drops the words, so the name keeps its room', async () => {
    setDims({ ...COVER, fontScale: 2 });
    await openDay();
    const cue = screen.getByTestId('row-start-chest-press', hidden);
    expect(within(cue).getByText('play_arrow', hidden)).toBeOnTheScreen();
    expect(within(cue).queryByText(copy['lift.row.start'], hidden)).toBeNull();
    // The spoken label is unchanged.
    expect(screen.getByTestId('row-chest-press').props.accessibilityLabel).toBe(
      fmt('lift.row.start.a11y', { machine: 'Chest press', status: '1 set' }),
    );
  });
});

describe('"Busy, do later" on the open card', () => {
  it('is a small visible button beside ⋯ (48 dp) with a spoken name and hint, and does what ⋯ › Do later does', async () => {
    // Through the menu.
    const viaMenu = await openDay();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('more-later-leg-press'));
    const menuDraft = loadDraft()!;
    const menuOpen = openSlots();
    await viaMenu.unmount();
    Storage.removeItemSync(DRAFT_KEY);

    // In one tap.
    await openDay();
    const busy = screen.getByTestId('busy-later-leg-press');
    // Task COVER: "Busy" beside ⋯; the spoken label is still the whole action.
    expect(within(busy).getByText(copy['lift.busyLater.short'])).toBeOnTheScreen();
    expect(busy.props.accessibilityLabel).toBe(fmt('lift.busyLater.a11y', { machine: 'Leg press' }));
    expect(busy.props.accessibilityHint).toBe(fmt('lift.more.later.a11y.hint', { machine: 'Leg press' }));
    await fireEvent.press(busy);
    const oneTap = loadDraft()!;
    expect(oneTap.order).toEqual(menuDraft.order);
    expect(oneTap.exercises).toEqual(menuDraft.exercises);
    expect(oneTap.busy).toEqual(menuDraft.busy);
    expect(openSlots()).toEqual(menuOpen);
    expect(openSlots()).toEqual(['chest-press']);
    expect(within(screen.getByTestId('row-leg-press')).getByText(fmt('lift.row.later', { machine: 'Leg press' }))).toBeOnTheScreen();
    // Spoken as "Moved to later", never the bare "later" the row shows (PM)
    expect(screen.getByTestId('row-leg-press').props.accessibilityLabel).toBe('Start Leg press now. Moved to later.');
  });

  it('a swapped row is spoken "Start {shown} now, instead of {planned}.", moved or not (QA nit on #217)', async () => {
    const other = swapOptions(fresh(), 'seated-row').find((x) => x.id !== 'seated-row')!;
    const swapped = swapTo(fresh(), 'seated-row', other.id);
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(swapped));
    const first = await openDay();
    expect(screen.getByTestId('row-seated-row').props.accessibilityLabel).toBe(
      `Start ${other.name} now, instead of Seated row. 1 set.`,
    );
    await first.unmount();

    Storage.setItemSync(DRAFT_KEY, JSON.stringify(doLater(swapped, 'seated-row')));
    await openDay();
    const label = screen.getByTestId('row-seated-row').props.accessibilityLabel as string;
    expect(label).toBe(`Start ${other.name} now, instead of Seated row. Moved to later.`);
    expect(label).not.toMatch(/Instead/);
  });

  it('on a Start now exercise: the choice goes, and current moves on as Do later does', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await fireEvent.press(screen.getByTestId('toggle-seated-row-0'));
    await fireEvent.press(screen.getByTestId('busy-later-seated-row'));
    expect(loadDraft()!.startNow).toBeUndefined();
    expect(loadDraft()!.exercises['seated-row'].sets[0].done).toBe(true);
    expect(openSlots()).toEqual(['leg-press']);
    // The rest that was running names what its end will open: the day's order.
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: 'Leg press' }), { exact: false });
  });

  it.each([
    ['the card\'s button', async (slot: string) => fireEvent.press(screen.getByTestId(`busy-later-${slot}`))],
    ['⋯ › Do later', async (slot: string) => {
      await fireEvent.press(screen.getByTestId(`more-${slot}`));
      await fireEvent.press(screen.getByTestId(`more-later-${slot}`));
    }],
  ])('put off mid-rest (%s): the bar\'s "Next" is the card that opens when the rest ends', async (_n, putOff) => {
    await openDay();
    // Out of order first, so the day's order and "what sits where it was" differ.
    await fireEvent.press(screen.getByTestId('row-lat-pulldown'));
    await finishOpen('lat-pulldown');
    await skipRest();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await fireEvent.press(screen.getByTestId('toggle-seated-row-0'));
    await putOff('seated-row');
    const named = String(loadDraft()!.rest!.nextLabel);
    expect(restNext()).toHaveTextContent(fmt('rest.bar.next', { exercise: named }), { exact: false });
    await advance(91_000);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    const [opened] = openSlots();
    expect(screen.getByTestId(`name-${opened}`)).toHaveTextContent(named);
    expect(opened).toBe('leg-press');
  });

  it('a Start now exercise swapped from its own card stays open, and current falls back cleanly after', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await fireEvent.press(screen.getByTestId('more-seated-row'));
    await fireEvent.press(screen.getByTestId('swap-open-seated-row'));
    const sheet = screen.getByTestId('swap-sheet-seated-row');
    const option = within(sheet).getAllByTestId(/^swap-seated-row-/)[0];
    await fireEvent.press(option);
    const d = loadDraft()!;
    expect(d.exercises['seated-row'].exercise).not.toBe('seated-row');
    expect(startedNow(d)).toBeNull();
    // No yank: the card the user is at stays open.
    expect(openSlots()).toEqual(['seated-row']);
    // A relaunch reads no stale choice: the day's order is current.
    await screen.unmount();
    await openDay();
    expect(openSlots()).toEqual(['leg-press']);
  });
});

describe('two panes at 752', () => {
  it('Start now selects the right pane, and its row is marked selected', async () => {
    setDims({ ...INNER });
    await openDay();
    expect(screen.getByTestId('pane-machine-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('row-seated-leg-curl'));
    expect(screen.getByTestId('pane-machine-seated-leg-curl')).toBeOnTheScreen();
    expect(screen.queryByTestId('pane-machine-leg-press')).toBeNull();
    expect(screen.getByTestId('row-seated-leg-curl').props.accessibilityState).toMatchObject({ selected: true });
    expect(loadDraft()!.startNow?.slot).toBe('seated-leg-curl');
    // Its one set this week: the card stays through the rest, then the day's order is current.
    await finishOpen('seated-leg-curl');
    expect(screen.getByTestId('pane-machine-seated-leg-curl')).toBeOnTheScreen();
    await skipRest();
    expect(screen.getByTestId('pane-machine-leg-press')).toBeOnTheScreen();
    expect(screen.getByTestId('row-leg-press').props.accessibilityState).toMatchObject({ selected: true });
  });
});

describe('gates unchanged', () => {
  it('a held readiness result still shows the gate, never the rows or Start now', async () => {
    setReadiness({ tier: 'hold', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    await openDay();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(screen.queryAllByTestId(/^row-start-/, hidden)).toHaveLength(0);
  });

  it('the stop-signs row stays on the day after Start now', async () => {
    await openDay();
    const before = screen.getAllByText(/stop/i, hidden).length;
    await fireEvent.press(screen.getByTestId('row-shoulder-press'));
    expect(screen.getAllByText(/stop/i, hidden).length).toBe(before);
  });
});

describe('progression stays with the exercise actually logged', () => {
  it('a session that jumps around saves each exercise\'s own sets; the next hint for each is from them', async () => {
    const weights: Partial<Record<SlotId, string>> = { 'seated-row': '70', 'chest-press': '50', 'leg-press': '90' };
    const first = await openDay();
    // Out of order: seated row, then chest press, then leg press (the busy one) last.
    for (const slot of ['seated-row', 'chest-press', 'leg-press'] as SlotId[]) {
      if (screen.queryByTestId(`row-${slot}`)) await fireEvent.press(screen.getByTestId(`row-${slot}`));
      expect(openSlots()).toEqual([slot]);
      await fireEvent.changeText(screen.getByTestId(`weight-${slot}`), weights[slot]!);
      await finishOpen(slot);
      await skipRest();
    }
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: Finish in the app's own sheet (ConfirmSheet)
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
    const [saved] = listSessions(db, 1);
    for (const slot of ['seated-row', 'chest-press', 'leg-press'] as SlotId[]) {
      const working = saved.sets.filter((s) => s.exerciseId === slot && !s.warmup);
      expect(working.length).toBeGreaterThan(0);
      for (const s of working) expect(s).toMatchObject({ done: true, weight: Number(weights[slot]) });
    }
    await first.unmount();

    // The next session: each card's last line and hint come from its own sets.
    await openDay();
    expect(loadDraft()!.startNow).toBeUndefined();
    const last = nearestLast(lastWeights(db, { gym: null }));
    for (const slot of ['seated-row', 'chest-press', 'leg-press'] as SlotId[]) {
      expect(last[slot].weight).toBe(Number(weights[slot]));
      if (screen.queryByTestId(`row-${slot}`)) await fireEvent.press(screen.getByTestId(`row-${slot}`));
      expect(screen.getByTestId(`last-${slot}`)).toHaveTextContent(`${formatWeight(Number(weights[slot]))} lb`, { exact: false });
      const hint = hintFor(last[slot], slot);
      const words = fmt(hintCopyKey(hint, slot), {
        nextWeight: 'nextWeight' in hint ? `${formatWeight(hint.nextWeight)} ${hint.unit}` : '',
        prevWeight: 'nextWeight' in hint ? `${formatWeight(hint.nextWeight)} ${hint.unit}` : '',
        reps: 'targetReps' in hint ? hint.targetReps : 12,
      });
      expect(screen.getByTestId(`hint-${slot}`)).toHaveTextContent(words);
    }
  });
});
