/**
 * Added lifts on the gym day (lift library design, goals 2 and 3): the "Add a lift" row behind its
 * switch, the picker adding a lift, the added lift's row and card after the plan's lifts, its sets
 * and rest, and ⋯ › Remove from today. The cover, 360 dp, 1.0.
 */
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, SLOTS, type EquipmentProfileValue } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { createGym, findGym, updateGym } from '@/features/gyms/data';
import type { GymRow } from '@/features/gyms/schema';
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
    expect(screen.getByTestId('picker-search')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'dumbbell row');
    await fireEvent.press(screen.getByTestId('picker-lift-db-row'));
    expect(screen.queryByTestId('picker-search')).toBeNull();
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual(['db-row']);
    // Keep it for later? (keepLift.test.tsx): Just today, then the card is there
    await fireEvent.press(screen.getByTestId('keep-today'));
    expect(screen.getByTestId('name-db-row')).toBeTruthy();
    expect(screen.getByTestId('badge-db-row')).toHaveTextContent(copy['lift.added.badge']);
  });
});

describe('an added lift on the day', () => {
  it('shows as a row after the plan’s lifts, with its badge in words; a tap opens its card', async () => {
    saveDraft(addLift(week2(), DEADLIFT));
    await openDay();
    expect(screen.getByTestId(`row-badge-${DEADLIFT}`)).toHaveTextContent(copy['lift.added.badge']);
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
    expect(screen.getByTestId('added-more-logged')).toHaveTextContent(copy['lift.menu.removeToday.logged']);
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
    // 135 lb, so it warms up (at the empty bar a barbell lift has no warm-up, the PM on #827)
    const d = addLift(week2(), DEADLIFT);
    saveDraft({ ...d, added: d.added!.map((a) => ({ ...a, weightText: '135' })) });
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

describe('what a pick writes (QA 1 on #775): the gym and this session', () => {
  type Eq = Record<string, Record<string, unknown> | undefined>;
  const SQUAT = 'barbell-back-squat';
  /** A gym, and a plan session at it, saved as the open draft. */
  const atGym = (equipment: EquipmentProfileValue): GymRow => {
    const gym = createGym(db, { name: 'Northside', preset: null, equipment });
    saveDraft(
      createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000bb', sequenceNo: 4, localDate: '2026-11-29', now: T, gym, lastUsed: NO_LAST_USED, last: {} }),
    );
    return gym;
  };
  const gymEq = (gym: GymRow) => findGym(db, gym.clientId)!.equipment as Eq;
  const draftEq = () => loadDraft()!.equipment as Eq;
  const pickFromPicker = async (query: string, id: string) => {
    await fireEvent.press(screen.getByTestId('add-lift'));
    await fireEvent.changeText(screen.getByTestId('picker-search'), query);
    await fireEvent.press(screen.getByTestId(`picker-lift-${id}`));
  };

  it('the rack question’s Yes marks the rack in the gym and in this session, and adds the lift', async () => {
    const gym = atGym({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as EquipmentProfileValue);
    await openDay();
    await pickFromPicker('back squat barbell', SQUAT);
    await fireEvent.press(screen.getByTestId('picker-safeties-yes'));
    expect(gymEq(gym).rack?.safeties).toBe(true);
    expect(draftEq().rack?.safeties).toBe(true);
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual([SQUAT]);
  });

  it.each(['no', 'notSure'] as const)('%s adds nothing and changes no equipment', async (answer) => {
    const gym = atGym({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as EquipmentProfileValue);
    const before = JSON.stringify(gymEq(gym));
    const draftBefore = JSON.stringify(draftEq());
    await openDay();
    await pickFromPicker('back squat barbell', SQUAT);
    await fireEvent.press(screen.getByTestId(`picker-safeties-${answer}`));
    expect(loadDraft()!.added).toBeUndefined();
    expect(JSON.stringify(gymEq(gym))).toBe(before);
    expect(JSON.stringify(draftEq())).toBe(draftBefore);
  });

  describe('a safeties downgrade on the gym since Start applies at once (the PM, after QA 1 on #775)', () => {
    const safe = { ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as EquipmentProfileValue;

    it('with the safeties there at Start, the squat goes straight in (the gate is open)', async () => {
      atGym(safe);
      await openDay();
      await pickFromPicker('back squat barbell', SQUAT);
      expect(screen.queryByTestId('picker-safeties-yes')).toBeNull();
      expect(loadDraft()!.added?.map((a) => a.id)).toEqual([SQUAT]);
    });

    it.each([
      ['set to No', { ...safe, rack: { safeties: false } }],
      ['the rack removed', { ...PRESETS['big-box'], barbell: {} }],
    ] as const)('%s mid-session: the picker asks the rack question again and adds nothing without Yes', async (_what, now) => {
      const gym = atGym(safe);
      await openDay();
      updateGym(db, gym.clientId, { equipment: now as EquipmentProfileValue });
      await pickFromPicker('back squat barbell', SQUAT);
      expect(screen.getByTestId('picker-safeties-yes')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('picker-safeties-no'));
      expect(loadDraft()!.added).toBeUndefined();
    });

    it('an upgrade to Yes mid-session waits for the next session', async () => {
      const gym = atGym({ ...safe, rack: { safeties: false } } as EquipmentProfileValue);
      await openDay();
      updateGym(db, gym.clientId, { equipment: safe });
      await pickFromPicker('back squat barbell', SQUAT);
      expect(screen.getByTestId('picker-safeties-yes')).toBeTruthy();
    });
  });

  it('Add to {gym} adds the missing family to the gym and this session, and never sets safeties', async () => {
    const gym = atGym(PRESETS['big-box']);
    await openDay();
    await pickFromPicker('deadlift barbell', DEADLIFT);
    await fireEvent.press(screen.getByTestId('picker-addEquip-yes'));
    expect(gymEq(gym).barbell).toBeDefined();
    expect(draftEq().barbell).toBeDefined();
    expect(gymEq(gym).rack?.safeties).not.toBe(true);
    expect(draftEq().rack?.safeties).not.toBe(true);
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual([DEADLIFT]);
  });

  it('Just pick the lift leaves the gym’s equipment as it was', async () => {
    const gym = atGym(PRESETS['big-box']);
    const before = JSON.stringify(gymEq(gym));
    await openDay();
    await pickFromPicker('deadlift barbell', DEADLIFT);
    await fireEvent.press(screen.getByTestId('picker-addEquip-no'));
    expect(JSON.stringify(gymEq(gym))).toBe(before);
    expect(draftEq().barbell).toBeUndefined();
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual([DEADLIFT]);
  });
});
