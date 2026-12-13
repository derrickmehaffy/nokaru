/**
 * J1: the first-run "Where do you train?" step (brief §1.1, Setup4 layout). It follows the
 * readiness check's "You're ready to start", once per account (kv gym.firstGymAsked).
 */
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { syncState } from '@/data/schema';
import { ReadinessFlow, ReadinessGate } from '@/features/gym/ReadinessGate';
import { READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '@/features/gym/readiness';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { createGym, listGyms } from '../data';
import { FIRST_GYM_ASKED_KEY, settleFirstGymAfterPull } from '../firstRun';

let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);
const GymText = () => <Text testID="gym-content">gym</Text>;

let db: Db;

beforeEach(() => {
  mockUuid = 0;
  mockDims.value = { width: 360, height: 840, scale: 2, fontScale: 1 };
  setClock(() => Date.parse('2026-11-29T18:00:00.000Z'));
  db = createDb('memory');
  pulled();
  for (const k of [READINESS_KEY, STOP_SIGNS_SEEN_KEY, FIRST_GYM_ASKED_KEY]) Storage.removeItemSync(k);
  resetReadinessCache();
});

afterEach(() => setClock(null));

/** The device has completed a gyms pull (sync_state.pulledAt). */
function pulled() {
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T17:00:00.000Z' }).onConflictDoNothing().run();
}

/** A gym another device made, as a pull lands it (it has a documentId). */
function serverGym() {
  createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
}

/** All "no", then the result's Continue and the stop signs' Continue. */
async function passReadiness(map: Record<string, 'yes' | 'no'> = {}) {
  for (const id of ['symptoms', 'disease', 'active', 'joint', 'other']) {
    await fireEvent.press(screen.getByTestId(`q-${id}-${map[id] ?? 'no'}`));
  }
  await fireEvent.press(screen.getByTestId('ready-submit'));
  expect(screen.getByTestId('ready-result-title').props.children).toBe("You're ready to start");
  await fireEvent.press(screen.getByTestId('ready-continue'));
  await fireEvent.press(screen.getByTestId('ready-finish'));
}

describe('first-run "Where do you train?"', () => {
  it('after "You\'re ready to start", Where do you train? shows the five presets', async () => {
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    expect(screen.getByTestId('first-gym')).toBeOnTheScreen();
    expect(screen.getByRole('header')).toHaveTextContent('Where do you train?');
    expect(screen.getByText("Pick what's there. You can change it any time.")).toBeOnTheScreen();
    for (const id of ['big-box', 'hotel', 'home-dumbbells', 'bodyweight', 'bodyweight-bands']) {
      expect(screen.getByTestId(`preset-${id}`)).toBeOnTheScreen();
    }
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    // Pre-selected like Add a gym (brief §1.3).
    expect(screen.getByTestId('preset-big-box')).toBeChecked();
    expect(screen.queryByTestId('gym-content')).toBeNull();
  });

  it('Skip is as prominent as Continue and creates nothing', async () => {
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    const skip = screen.getByTestId('first-gym-skip');
    const go = screen.getByTestId('first-gym-continue');
    expect(skip).toHaveTextContent('Skip for now');
    expect(go).toHaveTextContent('Continue');
    const s = StyleSheet.flatten(skip.props.style);
    const c = StyleSheet.flatten(go.props.style);
    // Same size, both full width: neither is a small link.
    expect(s.minHeight).toBe(c.minHeight);
    expect(s.minHeight).toBeGreaterThanOrEqual(56);
    expect(s.alignSelf).toBe('stretch');
    expect(c.alignSelf).toBe('stretch');
    expect(s.borderWidth).toBeGreaterThan(0);

    await fireEvent.press(skip);
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    expect(listGyms(db)).toHaveLength(0);
    expect(listOps(db)).toHaveLength(0);
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
  });

  it('Continue creates one default gym named after the preset', async () => {
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    await fireEvent.press(screen.getByTestId('preset-hotel'));
    expect(screen.getByTestId('preset-hotel')).toBeChecked();
    await fireEvent.press(screen.getByTestId('first-gym-continue'));
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    const all = listGyms(db);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: 'Hotel gym', preset: 'hotel', isDefault: true });
    const ops = listOps(db);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'gyms', op: 'create', clientId: all[0].clientId });
    expect(ops[0].payload).toMatchObject({ name: 'Hotel gym', preset: 'hotel', isDefault: true });
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
  });

  it('the step shows once; a later readiness re-check doesn\'t show it again', async () => {
    const view = await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    await fireEvent.press(screen.getByTestId('first-gym-skip'));
    await view.unmount();

    // The 12-month re-check runs the same flow through the gate.
    setReadiness(null);
    resetReadinessCache();
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    expect(screen.queryByTestId('first-gym')).toBeNull();
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
    // And the bare flow (the logger's re-check) never re-arms an answered ask.
    let done = false;
    await render(wrap(<ReadinessFlow db={db} onDone={() => (done = true)} />));
    await passReadiness();
    expect(done).toBe(true);
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
    expect(listGyms(db)).toHaveLength(0);
  });

  it('is not shown when the account already has a gym', async () => {
    serverGym();
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    expect(screen.queryByTestId('first-gym')).toBeNull();
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    expect(listGyms(db)).toHaveLength(1);
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
  });

  it('waits for the first gyms pull: before it, no step and nothing created', async () => {
    db = createDb('memory'); // a new device or an offline sign-in: gyms never pulled
    const view = await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    expect(screen.queryByTestId('first-gym')).toBeNull();
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    expect(listGyms(db)).toHaveLength(0);
    expect(listOps(db)).toHaveLength(0);
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('pending');
    await view.unmount();

    // The pull lands with zero gyms: the next time the gate opens, the step shows.
    pulled();
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    expect(screen.getByTestId('first-gym')).toBeOnTheScreen();
  });

  it('a pull that brings the account\'s gym answers it: the step never shows', async () => {
    db = createDb('memory');
    const view = await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    await view.unmount();
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('pending');

    // The first pull lands the gym and runs the gyms first-pull step (syncHooks)
    serverGym();
    pulled();
    settleFirstGymAfterPull(db);
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    expect(screen.queryByTestId('first-gym')).toBeNull();
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
    expect(listGyms(db)).toHaveLength(1);
  });

  it('a restart mid-step shows it again', async () => {
    const view = await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    expect(screen.getByTestId('first-gym')).toBeOnTheScreen();
    await view.unmount(); // killed without Skip or Continue

    resetReadinessCache();
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    expect(screen.getByTestId('first-gym')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('first-gym-skip'));
    expect(screen.getByTestId('gym-content')).toBeOnTheScreen();
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBe('1');
  });

  it('a doctor-first result held by the user never shows it', async () => {
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    for (const id of ['symptoms', 'disease', 'active', 'joint', 'other']) {
      await fireEvent.press(screen.getByTestId(`q-${id}-${id === 'disease' ? 'yes' : 'no'}`));
    }
    await fireEvent.press(screen.getByTestId('ready-submit'));
    await fireEvent.press(screen.getByTestId('ready-refer-walk'));
    expect(screen.getByTestId('ready-held')).toBeOnTheScreen();
    expect(screen.queryByTestId('first-gym')).toBeNull();
    expect(Storage.getItemSync(FIRST_GYM_ASKED_KEY)).toBeNull();
  });

  it.each([360, 752])('renders on the Setup4 layout at %i dp without clipping at fontScale 2', async (width) => {
    mockDims.value = { width, height: 840, scale: 2, fontScale: 2 };
    await render(wrap(<ReadinessGate db={db}><GymText /></ReadinessGate>));
    await passReadiness();
    const step = screen.getByTestId('first-gym');
    // Scrolls rather than clips: the step is a ScrollView, and nothing in it is cut to a line count.
    expect(screen.getByTestId('first-gym-scroll').type).toBe('RCTScrollView');
    for (const t of within(step).getAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
    for (const card of screen.getAllByRole('radio')) {
      const style = StyleSheet.flatten(card.props.style);
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
    }
    for (const id of ['first-gym-skip', 'first-gym-continue']) {
      const style = StyleSheet.flatten(screen.getByTestId(id).props.style);
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBeGreaterThanOrEqual(56);
    }
    // Each button has its own full-width row, Continue above Skip (UI/UX deep dive)
    const actions = screen.getByTestId('first-gym-actions');
    expect(StyleSheet.flatten(actions.props.style).flexDirection).toBe('column');
    const order = within(actions).getAllByRole('button').map((b) => b.props.testID);
    expect(order).toEqual(['first-gym-continue', 'first-gym-skip']);
    await act(async () => undefined);
  });
});
