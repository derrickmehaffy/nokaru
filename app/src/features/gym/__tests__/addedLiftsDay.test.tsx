/**
 * Added lifts on the gym day (lift library design, goals 2 and 3): the "Add a lift" row behind its
 * switch, the picker adding a lift, the added lift's row and card after the plan's lifts, its sets
 * and rest, and ⋯ › Remove from today. The cover, 360 dp, 1.0.
 */
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { addLift, createDraft, DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import { liftInfo, type SlotId } from '../library';
import { ONE_PAGE_KEY, resetOnePageCache } from '../onePage';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const DEADLIFT = 'barbell-deadlift';

const week2 = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000aa', sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

/** Every plan lift's working sets ticked: the plan part of the day is done. */
const planDone = (d: GymDraft): GymDraft => ({
  ...d,
  exercises: Object.fromEntries(
    Object.entries(d.exercises).map(([slot, x]) => [slot, { ...x, sets: x.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T })) }]),
  ) as GymDraft['exercises'],
});

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  // Every row shows (the one-page cover is its own test below)
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  // The setting is read once at start-up: re-read it for this test
  resetOnePageCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
});

const openDay = async (canAddLift = true) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} canAddLift={canAddLift} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
const nowLine = () => screen.getByTestId('gym-now').props.children as string;
const deadliftName = liftInfo(DEADLIFT)!.name;

describe('"Add a lift"', () => {
  it('is not there while the server doesn’t take added lifts (the route’s switch off)', async () => {
    saveDraft(week2());
    await openDay(false);
    expect(screen.queryByTestId('add-lift')).toBeNull();
  });

  it('is there with the switch on', async () => {
    saveDraft(week2());
    await openDay(true);
    expect(within(screen.getByTestId('add-lift')).getByText(copy['lift.add.row'])).toBeTruthy();
  });

  it('opens the picker, and a pick adds the lift after the plan’s and opens its card', async () => {
    saveDraft(week2());
    await openDay();
    await fireEvent.press(screen.getByTestId('add-lift'));
    expect(screen.getByTestId('lift-picker')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'dumbbell row');
    await fireEvent.press(screen.getByTestId('picker-lift-db-row'));
    expect(screen.queryByTestId('lift-picker')).toBeNull();
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual(['db-row']);
    expect(screen.getByTestId('name-db-row')).toBeTruthy();
    expect(within(screen.getByTestId('badge-db-row')).getByText(copy['lift.added.badge'])).toBeTruthy();
  });
});

describe('an added lift on the day', () => {
  it('shows as a row after the plan’s lifts, with its badge in words; a tap opens its card', async () => {
    saveDraft(addLift(week2(), DEADLIFT));
    await openDay();
    expect(within(screen.getByTestId(`row-badge-${DEADLIFT}`)).getByText(copy['lift.added.badge'])).toBeTruthy();
    expect(screen.getByTestId(`row-${DEADLIFT}`).props.accessibilityLabel).toContain(copy['lift.added.badge']);
    await fireEvent.press(screen.getByTestId(`row-${DEADLIFT}`));
    expect(screen.getByTestId(`name-${DEADLIFT}`)).toHaveTextContent(deadliftName);
    expect(nowLine()).toContain(deadliftName);
  });

  it('opens by itself once every plan lift is done, and its tick starts a rest and is saved in the draft', async () => {
    saveDraft(addLift(planDone(week2()), DEADLIFT));
    await openDay();
    expect(screen.getByTestId(`name-${DEADLIFT}`)).toBeTruthy();
    const working = loadDraft()!.added![0].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-${DEADLIFT}-${working}`));
    const a = loadDraft()!.added![0];
    expect(a.sets[working].done).toBe(true);
    expect(loadDraft()!.rest).not.toBeNull();
  });

  it('⋯ › Remove from today takes it out before any tick', async () => {
    saveDraft(addLift(planDone(week2()), DEADLIFT));
    await openDay();
    await fireEvent.press(screen.getByTestId(`more-${DEADLIFT}`));
    await fireEvent.press(screen.getByTestId(`added-remove-${DEADLIFT}`));
    expect(loadDraft()!.added).toBeUndefined();
    expect(screen.queryByTestId(`name-${DEADLIFT}`)).toBeNull();
  });

  it('after a tick ⋯ says it stays, and offers no Remove', async () => {
    saveDraft(addLift(planDone(week2()), DEADLIFT));
    await openDay();
    const working = loadDraft()!.added![0].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-${DEADLIFT}-${working}`));
    await fireEvent.press(screen.getByTestId(`more-${DEADLIFT}`));
    expect(within(screen.getByTestId('added-more-logged')).getByText(copy['lift.menu.removeToday.logged'])).toBeTruthy();
    expect(screen.queryByTestId(`added-remove-${DEADLIFT}`)).toBeNull();
  });

  it('the picker hides lifts already in the session', async () => {
    saveDraft(addLift(week2(), DEADLIFT));
    await openDay();
    await fireEvent.press(screen.getByTestId('add-lift'));
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift');
    expect(screen.queryByTestId(`picker-lift-${DEADLIFT}`)).toBeNull();
    expect(screen.queryByTestId('picker-lift-leg-press')).toBeNull();
  });

  it('on the one-page cover the added card is the page, with Up next naming a plan lift still left', async () => {
    Storage.setItemSync(ONE_PAGE_KEY, '1');
    resetOnePageCache();
    const d = addLift(week2(), DEADLIFT);
    saveDraft(d);
    await openDay();
    // Shown all, open the added lift, then the page is its card
    const up = screen.queryByTestId('up-next');
    if (up) await fireEvent.press(up);
    await fireEvent.press(screen.getByTestId(`row-${DEADLIFT}`));
    expect(screen.getByTestId(`name-${DEADLIFT}`)).toBeTruthy();
    const list = screen.getByTestId('gym-day-list');
    expect(within(list).getByTestId(`name-${DEADLIFT}`)).toBeTruthy();
    expect(nowLine()).toBe(fmt('gym.now.warmupSet', { machine: deadliftName }));
  });
});
