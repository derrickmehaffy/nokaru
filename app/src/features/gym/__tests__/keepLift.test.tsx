/**
 * Kept lifts on the gym day (lift library design, goal 3, PM calls 2 and 5): the keep question after
 * a pick, kept lifts appended when a session starts, "Not set up at {gym}" (with the safeties gate
 * from #773), and ⋯ › Stop adding this with Undo. The cover, 360 dp, 1.0.
 */
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MAX_KEPT_LIFTS, PRESETS, type EquipmentProfileValue } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { createGym, deleteGym, findGym, updateGym } from '@/features/gyms/data';
import { useGymsNotice } from '@/features/gyms/notice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { createDraft, DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import { keepLift, keptRowFor, keptRowsAll } from '../keptLifts';
import { keptLifts } from '../keptLiftsSchema';
import { ALL_LIFTS, liftInfo } from '../library';
import { ONE_PAGE_KEY, resetOnePageCache } from '../onePage';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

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
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const DEADLIFT = 'barbell-deadlift';
const SQUAT = 'barbell-back-squat';
type Eq = Record<string, Record<string, unknown> | undefined>;

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  resetOnePageCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  useAppConfig.setState({ liftLibrary: true });
  useGymsNotice.setState({ toast: null });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
  useAppConfig.setState({ liftLibrary: false });
});

/** The gym day with no session yet: Start creates it (initDraft), kept lifts included. */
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
const keptOps = () => listOps(db).filter((o) => o.entity === 'kept_lifts');
const addFromPicker = async (query: string, id: string) => {
  await fireEvent.press(screen.getByTestId('add-lift'));
  await fireEvent.changeText(screen.getByTestId('picker-search'), query);
  await fireEvent.press(screen.getByTestId(`picker-lift-${id}`));
};

describe('Keep it for later?', () => {
  it('asks after a pick; Just today is first and keeps nothing', async () => {
    await openDay();
    await addFromPicker('dumbbell row', 'db-row');
    const ask = screen.getByTestId('keep-today');
    expect(ask).toBeTruthy();
    // First in focus order: rendered before Keep it
    const ids = screen.getAllByTestId(/^keep-(today|keep)$/).map((n) => n.props.testID);
    expect(ids).toEqual(['keep-today', 'keep-keep']);
    await fireEvent.press(ask);
    expect(keptRowsAll(db)).toEqual([]);
    expect(keptOps()).toEqual([]);
    expect(loadDraft()!.added?.[0].kept).toBeUndefined();
  });

  it('Keep it keeps the lift (one row, one op), the card says Kept, and the toast says where to change it', async () => {
    await openDay();
    await addFromPicker('dumbbell row', 'db-row');
    await fireEvent.press(screen.getByTestId('keep-keep'));
    expect(keptRowsAll(db).map((r) => r.exerciseId)).toEqual(['db-row']);
    expect(keptOps()).toHaveLength(1);
    expect(loadDraft()!.added?.[0].kept).toBe(true);
    expect(screen.getByTestId('badge-db-row')).toHaveTextContent(copy['lift.added.kept.badge']);
    expect(useGymsNotice.getState().toast?.message).toBe(`${fmt('keep.kept', { lift: liftInfo('db-row')!.name })} ${copy['keep.kept.where']}`);
  });

  it('at the cap, Keep it says so and nothing throws', async () => {
    const others = ALL_LIFTS.filter((l) => l.slot === null && l.id !== 'db-row').slice(0, MAX_KEPT_LIFTS);
    for (const l of others) keepLift(db, l.id);
    // Kept lifts at start would fill the session: start without them for this one
    useAppConfig.setState({ liftLibrary: false });
    await openDay();
    useAppConfig.setState({ liftLibrary: true });
    await addFromPicker('dumbbell row', 'db-row');
    await fireEvent.press(screen.getByTestId('keep-keep'));
    expect(useGymsNotice.getState().toast?.message).toBe(copy['keep.full']);
    expect(keptRowFor(db, 'db-row')).toBeUndefined();
  });
});

describe('kept lifts in a new session', () => {
  it('are appended in the order kept, and a plan slot id is never added', async () => {
    // The store refuses a plan slot id (#771); a row from elsewhere (an older server, a pull) is
    // still never added to a session as an added lift
    expect(() => keepLift(db, 'leg-press')).toThrow();
    db.insert(keptLifts).values({ clientId: 'k0000000-0000-4000-8000-000000000001', updatedAt: '2026-11-01T10:00:00.000Z', exerciseId: 'leg-press', addedAt: '2026-11-01T10:00:00.000Z' }).run();
    keepLift(db, DEADLIFT, '2026-11-02T10:00:00.000Z');
    keepLift(db, 'db-row', '2026-11-03T10:00:00.000Z');
    await openDay();
    const added = loadDraft()!.added!;
    expect(added.map((a) => a.id)).toEqual([DEADLIFT, 'db-row']);
    expect(added.every((a) => a.kept)).toBe(true);
  });

  it('are left out while the server doesn’t take added lifts', async () => {
    keepLift(db, 'db-row');
    useAppConfig.setState({ liftLibrary: false });
    await openDay();
    expect(loadDraft()!.added).toBeUndefined();
  });
});

describe('Not set up at {gym}', () => {
  /** A gym (it becomes the session's), and the lift kept. */
  const keptAt = (equipment: EquipmentProfileValue, id: string) => {
    const gym = createGym(db, { name: 'Northside', preset: null, equipment, isDefault: true });
    keepLift(db, id);
    return gym;
  };

  it('a kept lift the gym can’t do is its own row, and Do it anyway brings it into the session', async () => {
    keptAt(PRESETS['big-box'], DEADLIFT);
    await openDay();
    expect(loadDraft()!.added![0].notSetUp).toBe(true);
    const row = screen.getByTestId(`notsetup-${DEADLIFT}`);
    expect(within(row).getByText(fmt('lift.notSetUp', { gym: 'Northside' }))).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`notsetup-anyway-${DEADLIFT}`));
    expect(loadDraft()!.added![0].notSetUp).toBeUndefined();
    expect(screen.queryByTestId(`notsetup-${DEADLIFT}`)).toBeNull();
    expect(screen.getByTestId(`row-${DEADLIFT}`)).toBeTruthy();
  });

  it('Add equipment adds what it needs to the gym and the session, never safeties, and brings it in', async () => {
    const gym = keptAt(PRESETS['big-box'], DEADLIFT);
    await openDay();
    await fireEvent.press(screen.getByTestId(`notsetup-add-${DEADLIFT}`));
    const eq = findGym(db, gym.clientId)!.equipment as Eq;
    expect(eq.barbell).toBeDefined();
    expect(eq.rack?.safeties).not.toBe(true);
    expect((loadDraft()!.equipment as Eq).barbell).toBeDefined();
    expect(loadDraft()!.added![0].notSetUp).toBeUndefined();
  });

  it('a gated lift offers no Do it anyway; Add equipment asks the rack question first', async () => {
    const gym = keptAt({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as EquipmentProfileValue, SQUAT);
    await openDay();
    expect(screen.queryByTestId(`notsetup-anyway-${SQUAT}`)).toBeNull();
    // Its line doesn't offer what isn't there (QA 1 on #787)
    expect(within(screen.getByTestId(`notsetup-${SQUAT}`)).getByText(copy['lift.notSetUp.sub.gated'])).toBeTruthy();
    expect(within(screen.getByTestId(`notsetup-${SQUAT}`)).queryByText(copy['lift.notSetUp.sub'])).toBeNull();
    await fireEvent.press(screen.getByTestId(`notsetup-add-${SQUAT}`));
    await fireEvent.press(screen.getByTestId(`notsetup-rack-yes-${SQUAT}`));
    expect((findGym(db, gym.clientId)!.equipment as Eq).rack?.safeties).toBe(true);
    expect((loadDraft()!.equipment as Eq).rack?.safeties).toBe(true);
    expect(loadDraft()!.added![0].notSetUp).toBeUndefined();
  });

  it.each(['no', 'notSure'] as const)('a gated lift’s %s changes nothing and says why', async (answer) => {
    const gym = keptAt({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as EquipmentProfileValue, SQUAT);
    const before = JSON.stringify(findGym(db, gym.clientId)!.equipment);
    await openDay();
    await fireEvent.press(screen.getByTestId(`notsetup-add-${SQUAT}`));
    await fireEvent.press(screen.getByTestId(`notsetup-rack-${answer}-${SQUAT}`));
    expect(screen.getByTestId(`notsetup-why-${SQUAT}`)).toHaveTextContent(copy['picker.safeties.why']);
    expect(JSON.stringify(findGym(db, gym.clientId)!.equipment)).toBe(before);
    expect(loadDraft()!.added![0].notSetUp).toBe(true);
  });
});

describe('the gate reads the gym as it is now (#785; QA 1 and the PM)', () => {
  const NO_LAST_USED = { 'leg-press': null, 'chest-press': null, 'seated-row': null, 'lat-pulldown': null, 'seated-leg-curl': null, 'shoulder-press': null };
  // A rack with safeties and no barbell: the kept squat isn't set up, but it isn't behind the gate
  const safeNoBar = { ...PRESETS['big-box'], rack: { safeties: true } } as EquipmentProfileValue;
  /** A session started at a gym with `atStart`, the squat kept (its "Not set up" row). */
  const started = (atStart: EquipmentProfileValue) => {
    const gym = createGym(db, { name: 'Northside', preset: null, equipment: atStart, isDefault: true });
    saveDraft(createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000cc', sequenceNo: 4, localDate: '2026-11-29', now: T, gym, lastUsed: NO_LAST_USED, last: {}, kept: [SQUAT] }));
    return gym;
  };

  it('with the safeties there, the row offers Do it anyway', async () => {
    started(safeNoBar);
    await openDay();
    expect(screen.getByTestId(`notsetup-anyway-${SQUAT}`)).toBeTruthy();
  });

  it('safeties set to No since Start: no Do it anyway, the rack question first', async () => {
    const gym = started(safeNoBar);
    updateGym(db, gym.clientId, { equipment: { ...safeNoBar, rack: { safeties: false } } as EquipmentProfileValue });
    await openDay();
    expect(screen.queryByTestId(`notsetup-anyway-${SQUAT}`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`notsetup-add-${SQUAT}`));
    expect(screen.getByTestId(`notsetup-rack-yes-${SQUAT}`)).toBeTruthy();
  });

  it('the session’s gym gone: fails closed, as no rack', async () => {
    const gym = started(safeNoBar);
    deleteGym(db, gym.clientId);
    expect(findGym(db, gym.clientId)).toBeFalsy();
    await openDay();
    expect(screen.queryByTestId(`notsetup-anyway-${SQUAT}`)).toBeNull();
  });
});

describe('⋯ › Stop adding this', () => {
  it('stops keeping it (today’s stays), and Undo keeps it again', async () => {
    keepLift(db, 'db-row');
    await openDay();
    await fireEvent.press(screen.getByTestId('row-db-row'));
    await fireEvent.press(screen.getByTestId('more-db-row'));
    await fireEvent.press(screen.getByTestId('added-stop-db-row'));
    expect(keptRowFor(db, 'db-row')).toBeUndefined();
    expect(loadDraft()!.added?.map((a) => a.id)).toEqual(['db-row']);
    expect(loadDraft()!.added![0].kept).toBeUndefined();
    expect(useGymsNotice.getState().toast?.message).toBe(fmt('lift.menu.stopAdding.done', { lift: liftInfo('db-row')!.name }));
    await fireEvent.press(within(screen.getByTestId('toast')).getByText(copy['rest.action.undo']));
    expect(keptRowFor(db, 'db-row')).toBeDefined();
    expect(loadDraft()!.added![0].kept).toBe(true);
  });

  it('isn’t offered for a lift that isn’t kept', async () => {
    await openDay();
    await addFromPicker('dumbbell row', 'db-row');
    await fireEvent.press(screen.getByTestId('keep-today'));
    await fireEvent.press(screen.getByTestId('more-db-row'));
    expect(screen.queryByTestId('added-stop-db-row')).toBeNull();
  });
});
