/**
 * Coaching for added lifts (lift library design, goal 4; docs/reference/lift-library.md §3): the
 * barbell tier note before a first-ever add on a caution or refer day, and "First time? Start with
 * the empty bar." on a barbell lift's card with no history. The cover, 360 dp, 1.0.
 */
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { saveSession } from '../data';
import { addLift, createDraft, DRAFT_KEY, loadDraft, saveDraft, toSessionInput, updateAdded, type GymDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import { liftInfo, type SlotId } from '../library';
import { ONE_PAGE_KEY, resetOnePageCache } from '../onePage';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY, type ReadinessTier } from '../readiness';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const DEADLIFT = 'barbell-deadlift';
const deadliftName = liftInfo(DEADLIFT)!.name;

const draftAt = (seq: number, clientId: string): GymDraft =>
  createDraft({ clientId, sequenceNo: seq, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

let db: Db;
const withTier = (tier: ReadinessTier) =>
  setReadiness({ tier, date: '2026-11-29', cleared: tier === 'refer', notes: { disease: tier === 'refer', joint: tier === 'caution' } });
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  resetOnePageCache();
  resetReadinessCache();
  withTier('start');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
});

const openDay = async () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} canAddLift />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
/** Add a lift › the deadlift (no gym: nothing to ask about equipment). */
const pickDeadlift = async () => {
  await fireEvent.press(screen.getByTestId('add-lift'));
  await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
  await fireEvent.press(screen.getByTestId(`picker-lift-${DEADLIFT}`));
};

describe('the barbell tier note (§3.3)', () => {
  it('caution: the note before the add, without the refer line; Add it adds the lift', async () => {
    withTier('caution');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c1'));
    await openDay();
    await pickDeadlift();
    expect(loadDraft()!.added).toBeUndefined();
    const note = screen.getByTestId('tier-note-body');
    expect(within(note).getByText(copy['tierNote.barbell.body'])).toBeTruthy();
    expect(within(note).getByText(copy['tierNote.barbell.breath'])).toBeTruthy();
    expect(screen.queryByTestId('tier-note-refer')).toBeNull();
    await fireEvent.press(screen.getByTestId('tier-note-add'));
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual([DEADLIFT]);
  });

  it('refer: the refer line too, and Pick another comes first; it reopens the picker', async () => {
    withTier('refer');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c2'));
    await openDay();
    await pickDeadlift();
    expect(screen.getByTestId('tier-note-refer')).toHaveTextContent(copy['tierNote.barbell.refer']);
    const order = screen.getAllByTestId(/^tier-note-(add|other)$/).map((n) => n.props.testID);
    expect(order).toEqual(['tier-note-other', 'tier-note-add']);
    await fireEvent.press(screen.getByTestId('tier-note-other'));
    expect(loadDraft()!.added).toBeUndefined();
    expect(screen.getByTestId('picker-search')).toBeTruthy();
  });

  it('tier none: no note, the lift is added at once', async () => {
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c3'));
    await openDay();
    await pickDeadlift();
    expect(screen.queryByTestId('tier-note-body')).toBeNull();
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual([DEADLIFT]);
  });

  it('a lift done before: the note every caution or refer day too, titled for today (the PM, after Security on #790)', async () => {
    // Session 3 with the deadlift done, saved
    let past = addLift(draftAt(3, 'c0000000-0000-4000-8000-0000000000d3'), DEADLIFT);
    past = updateAdded(past, DEADLIFT, (a) => ({ ...a, weightText: '65', sets: a.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T - 86_400_000 })) }));
    saveSession(db, toSessionInput(past, T - 86_000_000));
    withTier('caution');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c4'));
    await openDay();
    await pickDeadlift();
    expect(loadDraft()!.added).toBeUndefined();
    expect(screen.getByTestId('tier-note-body')).toBeTruthy();
    expect(screen.getByText(fmt('tierNote.kept.title', { lift: deadliftName }))).toBeTruthy();
    expect(screen.queryByText(fmt('tierNote.barbell.title', { lift: deadliftName }))).toBeNull();
    await fireEvent.press(screen.getByTestId('tier-note-add'));
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual([DEADLIFT]);
  });

  it('a first time is titled "Before your first {lift}"', async () => {
    withTier('caution');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000ca'));
    await openDay();
    await pickDeadlift();
    expect(screen.getByText(fmt('tierNote.barbell.title', { lift: deadliftName }))).toBeTruthy();
  });

  it('a lift without a tier note never shows one', async () => {
    withTier('refer');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c5'));
    await openDay();
    await fireEvent.press(screen.getByTestId('add-lift'));
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'dumbbell row');
    await fireEvent.press(screen.getByTestId('picker-lift-db-row'));
    expect(screen.queryByTestId('tier-note-body')).toBeNull();
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual(['db-row']);
  });
});

describe('first time with a bar', () => {
  it('a barbell lift with no history says to start with the empty bar; a dumbbell lift doesn’t', async () => {
    saveDraft(addLift(addLift(draftAt(4, 'c0000000-0000-4000-8000-0000000000c6'), DEADLIFT), 'db-row'));
    await openDay();
    await fireEvent.press(screen.getByTestId(`row-${DEADLIFT}`));
    expect(screen.getByTestId(`first-bar-${DEADLIFT}`)).toHaveTextContent(copy['lift.firstTime.start']);
    // Read first, before how to pick a weight (QA 1 on #789)
    const lines = screen.getAllByTestId(new RegExp(`^first-(bar|time)-${DEADLIFT}$`)).map((n) => n.props.testID);
    expect(lines).toEqual([`first-bar-${DEADLIFT}`, `first-time-${DEADLIFT}`]);
    expect(screen.getByTestId(`name-${DEADLIFT}`)).toHaveTextContent(deadliftName);
    await fireEvent.press(screen.getByTestId('row-db-row'));
    expect(screen.queryByTestId('first-bar-db-row')).toBeNull();
    expect(fmt('tierNote.barbell.title', { lift: deadliftName })).toContain(deadliftName);
  });
});

describe('QA 1 on #789: the two gaps', () => {
  const tall = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style)?.minHeight;

  it('the empty-bar line goes once the lift has a history', async () => {
    let past = addLift(draftAt(3, 'c0000000-0000-4000-8000-0000000000d5'), DEADLIFT);
    past = updateAdded(past, DEADLIFT, (a) => ({ ...a, weightText: '65', sets: a.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T - 86_400_000 })) }));
    saveSession(db, toSessionInput(past, T - 86_000_000));
    saveDraft(addLift(draftAt(4, 'c0000000-0000-4000-8000-0000000000c7'), DEADLIFT));
    await openDay();
    await fireEvent.press(screen.getByTestId(`row-${DEADLIFT}`));
    expect(screen.getByTestId(`name-${DEADLIFT}`)).toHaveTextContent(deadliftName);
    expect(screen.queryByTestId(`first-bar-${DEADLIFT}`)).toBeNull();
  });

  it('refer: Pick another is the primary button and Add it is not; caution: the other way round', async () => {
    withTier('refer');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c8'));
    await openDay();
    await pickDeadlift();
    expect(tall('tier-note-other')).toBe(64);
    expect(tall('tier-note-add')).not.toBe(64);
  });

  it('caution: Add it is the primary button', async () => {
    withTier('caution');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000c9'));
    await openDay();
    await pickDeadlift();
    expect(tall('tier-note-add')).toBe(64);
    expect(tall('tier-note-other')).not.toBe(64);
  });
});

describe('a kept or repeated barbell lift on a caution or refer day (the PM, after Security on #789)', () => {
  /** Session 4 with the deadlift already in it, as kept lifts and repeats bring them at Start. */
  const startedWithDeadlift = (clientId: string) => saveDraft(addLift(draftAt(4, clientId), DEADLIFT, { kept: true }));
  const openItsCard = async () => fireEvent.press(screen.getByTestId(`row-${DEADLIFT}`));

  it('caution: the note the first time its card opens today; Keep it today settles it for the session', async () => {
    withTier('caution');
    startedWithDeadlift('c0000000-0000-4000-8000-0000000000e1');
    await openDay();
    expect(screen.queryByTestId('kept-tier-note-body')).toBeNull();
    await openItsCard();
    const note = screen.getByTestId('kept-tier-note-body');
    expect(within(note).getByText(copy['tierNote.barbell.body'])).toBeTruthy();
    expect(screen.queryByTestId('kept-tier-note-refer')).toBeNull();
    expect(screen.getAllByTestId(/^kept-tier-note-(keep|skip)$/).map((n) => n.props.testID)).toEqual(['kept-tier-note-keep', 'kept-tier-note-skip']);
    await fireEvent.press(screen.getByTestId('kept-tier-note-keep'));
    expect(screen.queryByTestId('kept-tier-note-body')).toBeNull();
    expect(loadDraft()!.tierNoted).toEqual([DEADLIFT]);
    expect(loadDraft()!.added![0].skipped).toBeUndefined();
  });

  it('refer: the refer line, Skip it today first; it skips the lift for today', async () => {
    withTier('refer');
    startedWithDeadlift('c0000000-0000-4000-8000-0000000000e2');
    await openDay();
    await openItsCard();
    expect(screen.getByTestId('kept-tier-note-refer')).toHaveTextContent(copy['tierNote.barbell.refer']);
    expect(screen.getAllByTestId(/^kept-tier-note-(keep|skip)$/).map((n) => n.props.testID)).toEqual(['kept-tier-note-skip', 'kept-tier-note-keep']);
    await fireEvent.press(screen.getByTestId('kept-tier-note-skip'));
    expect(loadDraft()!.added![0].skipped).toBe(true);
    expect(loadDraft()!.tierNoted).toEqual([DEADLIFT]);
    // Its toast's Undo brings it back for today, and the note stays answered (QA 1 on #790)
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('tierNote.kept.skipped', { lift: deadliftName }), { exact: false });
    await fireEvent.press(screen.getByLabelText(copy['rest.action.undo']));
    expect(loadDraft()!.added![0].skipped).toBeUndefined();
    await openItsCard();
    expect(screen.queryByTestId('kept-tier-note-body')).toBeNull();
  });

  it('every such day, even for a lift done before (the tier is about today)', async () => {
    let past = addLift(draftAt(3, 'c0000000-0000-4000-8000-0000000000d4'), DEADLIFT);
    past = updateAdded(past, DEADLIFT, (a) => ({ ...a, weightText: '65', sets: a.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T - 86_400_000 })) }));
    saveSession(db, toSessionInput(past, T - 86_000_000));
    withTier('caution');
    startedWithDeadlift('c0000000-0000-4000-8000-0000000000e3');
    await openDay();
    await openItsCard();
    expect(screen.getByTestId('kept-tier-note-body')).toBeTruthy();
  });

  it('settled once: a relaunch mid-session doesn\'t show it again', async () => {
    withTier('caution');
    startedWithDeadlift('c0000000-0000-4000-8000-0000000000e4');
    saveDraft({ ...loadDraft()!, tierNoted: [DEADLIFT] });
    await openDay();
    await openItsCard();
    expect(screen.queryByTestId('kept-tier-note-body')).toBeNull();
  });

  it('tier none: no note', async () => {
    startedWithDeadlift('c0000000-0000-4000-8000-0000000000e5');
    await openDay();
    await openItsCard();
    expect(screen.queryByTestId('kept-tier-note-body')).toBeNull();
  });

  it('a lift picked today follows the pick rule: no second note on its card', async () => {
    withTier('caution');
    saveDraft(draftAt(4, 'c0000000-0000-4000-8000-0000000000e6'));
    await openDay();
    await pickDeadlift();
    await fireEvent.press(screen.getByTestId('tier-note-add'));
    expect(screen.queryByTestId('kept-tier-note-body')).toBeNull();
    expect(loadDraft()!.tierNoted).toEqual([DEADLIFT]);
  });
});
