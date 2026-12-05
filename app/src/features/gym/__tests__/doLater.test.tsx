/**
 * H3 (optional, D12): a busy lift can be done later (brief §3.3). "Do later" in the swap
 * sheet moves the slot after the last unfinished one; the order is part of the draft.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { listSessions } from '../data';
import { createDraft, doLater, DRAFT_KEY, loadDraft, nextLabelAfter, slotName, slotOrder, upgradeDraft, type GymDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import type { SlotId } from '../library';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
});

const draft = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-000000000001', sequenceNo: 1, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
const finishSlot = (d: GymDraft, slot: SlotId): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true })) } },
});
const cardOrder = () => screen.getAllByTestId(/^machine-/).map((c) => c.props.testID.replace('machine-', ''));

async function openDay() {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}


/** Swap now opens from the card's ⋯ menu (gym density E): ⋯, then Swap. */
async function openSwapMenu(slot: string) {
  await expand(slot);
  await fireEvent.press(screen.getByTestId(`more-${slot}`));
  await fireEvent.press(screen.getByTestId(`swap-open-${slot}`));
}

describe('Do later', () => {
  it('moves the slot after the last unfinished slot and keeps its sets', async () => {
    // Pure: with the shoulder press finished, the leg press goes after the leg curl.
    const d = finishSlot(draft(), 'shoulder-press');
    const later = doLater(d, 'leg-press');
    expect(slotOrder(later)).toEqual(['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'leg-press', 'shoulder-press']);
    expect(later.exercises['leg-press']).toBe(d.exercises['leg-press']);
    expect(slotOrder(draft())).toEqual([...SLOTS]);

    // Through the sheet: a logged warm-up set stays with the slot.
    await openDay();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await openSwapMenu('leg-press');
    await fireEvent.press(within(screen.getByTestId('swap-sheet-leg-press')).getByRole('button', { name: 'Do later' }));
    expect(screen.queryByTestId('swap-sheet-leg-press')).toBeNull();
    expect(cardOrder()).toEqual(['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press', 'leg-press']);
    expect(loadDraft()?.exercises['leg-press'].sets[0].done).toBe(true);
    // Not a swap: nothing joins the busy list and the exercise is the same.
    expect(loadDraft()).toMatchObject({ busy: [], exercises: { 'leg-press': { exercise: 'leg-press' } } });
  });

  it('a moved slot is no longer the open one; the next slot opens, and the moved one reads "later"', async () => {
    await openDay();
    expect(screen.getByTestId('weight-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('more-later-leg-press'));
    expect(screen.queryByTestId('weight-leg-press')).toBeNull();
    expect(screen.getByTestId('weight-chest-press')).toBeOnTheScreen();
    expect(within(screen.getByTestId('row-leg-press')).getByText(fmt('lift.row.later', { machine: 'Leg press' }))).toBeOnTheScreen();
    // Opened by hand, then moved: it closes too.
    await expand('seated-row');
    await fireEvent.press(screen.getByTestId('more-seated-row'));
    await fireEvent.press(screen.getByTestId('more-later-seated-row'));
    expect(screen.getByTestId('weight-chest-press')).toBeOnTheScreen();
    expect(screen.queryByTestId('weight-seated-row')).toBeNull();
  });

  it('the order survives a remount', async () => {
    const view = await openDay();
    await openSwapMenu('chest-press');
    await fireEvent.press(within(screen.getByTestId('swap-sheet-chest-press')).getByRole('button', { name: 'Do later' }));
    const order = cardOrder();
    expect(order.at(-1)).toBe('chest-press');
    await view.unmount();
    await openDay();
    expect(cardOrder()).toEqual(order);
    // A stored order that isn't the 6 slots is dropped, not trusted.
    expect(slotOrder(upgradeDraft({ ...loadDraft(), order: ['leg-press', 'leg-press'] })!)).toEqual([...SLOTS]);
  });

  it("saved sets keep each slot's own setIndex order", async () => {
    await openDay();
    await openSwapMenu('leg-press');
    await fireEvent.press(within(screen.getByTestId('swap-sheet-leg-press')).getByRole('button', { name: 'Do later' }));
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await act(async () => undefined);
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: Finish in the app's own sheet (ConfirmSheet)
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
    const [row] = listSessions(db, 1);
    const leg = row.sets.filter((s) => s.exerciseId === 'leg-press').map((s) => s.setIndex);
    expect(leg).toEqual([...leg].sort((a, b) => a - b));
    expect(leg[0]).toBe(0);
    // Program order in the payload, as before: the plan's order is the record, not the day's.
    expect(row.sets.map((s) => s.exerciseId)[0]).toBe('leg-press');
  });

  it('"Next:" names the next slot with an undone set, passing over slots already done', () => {
    // Program order; the seated row was done first, out of order.
    let d = finishSlot(draft(), 'seated-row');
    d = finishSlot(d, 'chest-press');
    expect(nextLabelAfter(d, 'chest-press', 1)).toBe(slotName(d, 'lat-pulldown'));
    // Everything after is done: the earlier slot still to do comes next, not a finished one.
    for (const s of ['lat-pulldown', 'seated-leg-curl', 'shoulder-press'] as SlotId[]) d = finishSlot(d, s);
    expect(nextLabelAfter(d, 'chest-press', 1)).toBe(slotName(d, 'leg-press'));
    // Nothing left at all: the finisher.
    d = finishSlot(d, 'leg-press');
    expect(nextLabelAfter(d, 'chest-press', 1)).toBe('Finisher');
  });

  it('during a rest after Do later, "Next:" skips a slot whose sets are all done', async () => {
    await openDay();
    await openSwapMenu('leg-press');
    await fireEvent.press(within(screen.getByTestId('swap-sheet-leg-press')).getByRole('button', { name: 'Do later' }));
    expect(cardOrder()).toEqual(['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press', 'leg-press']);
    const tickAll = async (slot: SlotId) => {
      const n = loadDraft()!.exercises[slot].sets.length;
      await expand(slot);
      for (let i = 0; i < n; i++) await fireEvent.press(screen.getByTestId(`toggle-${slot}-${i}`));
    };
    // The seated row first, then the chest press: the rest after the last chest set.
    await tickAll('seated-row');
    await tickAll('chest-press');
    const d = loadDraft()!;
    expect(within(screen.getByTestId('rest-panel')).getByText(new RegExp(`Next: ${slotName(d, 'lat-pulldown')}`))).toBeOnTheScreen();
    expect(within(screen.getByTestId('rest-panel')).queryByText(new RegExp(`Next: ${slotName(d, 'seated-row')}`))).toBeNull();
    // With only the deferred slot left after the shoulder press, it is named, never a done one.
    await tickAll('lat-pulldown');
    await tickAll('seated-leg-curl');
    await tickAll('shoulder-press');
    expect(within(screen.getByTestId('rest-panel')).getByText(new RegExp(`Next: ${slotName(d, 'leg-press')}`))).toBeOnTheScreen();
  });
});
