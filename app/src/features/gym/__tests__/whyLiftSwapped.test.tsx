/**
 * Why a planned lift is done as another (owner feedback 2026-12-30): when the gym lacks what the
 * plan's lift needs, the card says so ("needs a rack with safeties that catch the bar", or the
 * equipment it lacks) and offers Gym setup. A swap for another reason says nothing more. Synthetic
 * names and figures.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, type EquipmentProfileValue } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { resetSyncRuntime } from '@/data/sync';
import { createGym } from '@/features/gyms/data';
import { useGymChoice } from '@/state/gymChoice';
import { useNetwork } from '@/state/network';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { trainingPlans } from '../trainingPlansSchema';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { liftName, type SlotId } from '../library';
import { missingReason } from '../liftPicker';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T0 = new Date(2026, 10, 29, 12).getTime();
const ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;
let ids: number;

beforeEach(() => {
  setClock(() => T0);
  ids = 0;
  setIdSource(() => ID(++ids));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  useNetwork.getState().setOnline(true);
  db = createDb('memory');
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  resetAppConfig();
  useAppConfig.setState({ gymRepeats: true, trainingPlans: true });
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  useNetwork.getState().setOnline(null);
  Storage.removeItemSync(DRAFT_KEY);
  jest.restoreAllMocks();
});



const lift = (key: string, exerciseId: string) => ({ key, exerciseId, sets: 2, optionalSets: 0, repMin: 8, repMax: 12, restSec: 75, warmup: false, progression: 'double' });
const insertPlan = (exerciseId: string) =>
  db.insert(trainingPlans)
    .values({
      clientId: 'p1',
      documentId: 'plandoc1',
      updatedAt: new Date(T0).toISOString(),
      deletedAt: null,
      name: 'Example plan',
      source: 'scratch',
      templateId: null,
      weeks: 4,
      days: [{ key: 'a', name: 'Day A', warmupMin: 5, finisherMin: 0, lifts: [lift('a-main', exerciseId)] }],
      weekdays: null,
      lighterWeeks: [],
      weekSets: [],
      active: true,
      revision: 2,
    } as never)
    .run();
const noRack = (): EquipmentProfileValue => {
  // A barbell and a bench but no rack (the big-box preset has neither a barbell nor a rack)
  const { rack: _rack, ...rest } = PRESETS['big-box'] as Record<string, unknown>;
  return { ...rest, barbell: {} } as EquipmentProfileValue;
};

async function renderDay(onOpenGymEquipment?: (id: string) => void, liftId = 'barbell-bench-press') {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} onOpenGymEquipment={onOpenGymEquipment} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  const row = screen.queryByTestId(`row-${liftId}`);
  if (row) await fireEvent.press(row);
}

describe('missingReason', () => {
  it('a rack not known to have safeties, the families a gym lacks, or nothing', () => {
    expect(missingReason(noRack(), 'barbell-bench-press')).toEqual({ kind: 'safeties' });
    // No barbell either: the barbell is named, not just the rack
    const bare = missingReason(PRESETS['big-box'] as EquipmentProfileValue, 'barbell-bench-press');
    expect(bare).toMatchObject({ kind: 'missing' });
    expect(bare && bare.kind === 'missing' ? bare.families : []).toContain('barbell');
    expect(missingReason({ ...noRack(), rack: { safeties: false } } as EquipmentProfileValue, 'barbell-back-squat')).toEqual({ kind: 'safeties' });
    expect(missingReason(PRESETS['big-box'] as EquipmentProfileValue, 'leg-press')).toBeNull();
    const none = missingReason({} as EquipmentProfileValue, 'leg-press');
    expect(none?.kind).toBe('missing');
  });
});

describe('the card', () => {
  it('a plan’s barbell bench at a gym with a barbell but no rack: it says why, with Gym setup', async () => {
    insertPlan('barbell-bench-press');
    const gym = createGym(db, { name: 'Example gym', preset: null, equipment: noRack(), isDefault: true });
    const open = jest.fn();
    await renderDay(open);
    expect(loadDraft()?.exercises['barbell-bench-press' as SlotId]?.exercise).not.toBe('barbell-bench-press');
    expect(screen.getByTestId('why-missing-barbell-bench-press')).toHaveTextContent(`${liftName('barbell-bench-press')} needs a rack with safeties that catch the bar.`);
    // Swapped (the card's Gym setup) or not possible here (the row's Change equipment): either opens Gym setup
    await fireEvent.press(screen.queryByTestId('why-missing-setup-barbell-bench-press') ?? screen.getByTestId('skip-change-barbell-bench-press'));
    expect(open).toHaveBeenCalledWith(gym.clientId);
  });

  it('a plan’s leg press at a hotel gym: done as another, and the card says what the gym lacks', async () => {
    insertPlan('leg-press');
    createGym(db, { name: 'Example gym', preset: 'hotel', equipment: PRESETS.hotel as EquipmentProfileValue, isDefault: true });
    await renderDay(jest.fn(), 'leg-press');
    expect(loadDraft()?.exercises['leg-press' as SlotId]?.exercise).not.toBe('leg-press');
    expect(screen.getByTestId('why-missing-leg-press')).toHaveTextContent(new RegExp(`^${liftName('leg-press')} needs a leg press machine\\.`)); // then Gym setup's button
  });

  it('done as planned: no reason line', async () => {
    insertPlan('barbell-bench-press');
    createGym(db, { name: 'Example gym', preset: null, equipment: { ...noRack(), rack: { safeties: true } } as EquipmentProfileValue, isDefault: true });
    await renderDay();
    expect(screen.queryByTestId('why-missing-barbell-bench-press')).toBeNull();
  });
});
