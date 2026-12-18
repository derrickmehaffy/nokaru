/**
 * J2 (optional, D12): the check-in reminder (brief §1.8). A device preference under
 * Settings › Gym, off by default; on, the Move card says how you check in at the session's
 * gym ("Check in: key fob"). Never synced, never an outbox op, kept across an account clear.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { clearGymAccountState } from '@/features/gym/accountState';
import { MoveSummary } from '@/features/gym/MoveSummary';
import { resetReadinessCache, setReadiness } from '@/features/gym/readiness';
import { ThemeProvider } from '@/theme/ThemeProvider';
import {
  CHECK_IN_REMINDER_KEY,
  checkInReminderLine,
  checkInReminderOn,
  resetCheckInReminderCache,
  setCheckInReminder,
} from '../checkInReminder';
import { CheckInReminderRow } from '../CheckInReminderRow';
import { createGym, updateGym } from '../data';

let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);

let db: Db;

beforeEach(() => {
  mockUuid = 0;
  setClock(() => new Date(2026, 10, 29, 12).getTime());
  db = createDb('memory');
  Storage.removeItemSync(CHECK_IN_REMINDER_KEY);
  resetCheckInReminderCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});

afterEach(() => setClock(null));

const move = () => wrap(<MoveSummary db={db} onStart={() => undefined} />);

describe('check-in reminder', () => {
  it('the reminder is off by default', async () => {
    expect(checkInReminderOn()).toBe(false);
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    updateGym(db, g.clientId, { checkIn: 'key-fob' });
    await render(move());
    expect(screen.queryByTestId('checkin-reminder')).toBeNull();
    await render(wrap(<CheckInReminderRow />));
    expect(screen.getByRole('switch', { name: /Show how I check in/ })).not.toBeChecked();
  });

  it('on, the Move card shows "Check in: key fob" for a gym with key-fob', async () => {
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    updateGym(db, g.clientId, { checkIn: 'key-fob' });
    await render(wrap(<CheckInReminderRow />));
    await fireEvent.press(screen.getByRole('switch', { name: /Show how I check in/ }));
    expect(screen.getByRole('switch', { name: /Show how I check in/ })).toBeChecked();
    expect(checkInReminderOn()).toBe(true);
    await render(move());
    expect(screen.getByTestId('checkin-reminder')).toHaveTextContent('Check in: key fob');
    expect(checkInReminderLine({ checkIn: 'front-desk' })).toBe('Check in: front desk');
  });

  it('no line when the gym has no method', async () => {
    setCheckInReminder(true);
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    await render(move());
    expect(screen.queryByTestId('checkin-reminder')).toBeNull();
    expect(checkInReminderLine({ checkIn: null })).toBeNull();
    expect(checkInReminderLine(null)).toBeNull();
  });

  it('"Other" gives no line (never "Check in: other")', async () => {
    setCheckInReminder(true);
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    updateGym(db, g.clientId, { checkIn: 'other' });
    await render(move());
    expect(screen.queryByTestId('checkin-reminder')).toBeNull();
    expect(checkInReminderLine({ checkIn: 'other' })).toBeNull();
  });

  it('the setting writes no outbox op, and an account clear keeps it', async () => {
    const g = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    updateGym(db, g.clientId, { checkIn: 'card' });
    const before = listOps(db).length;
    await render(wrap(<CheckInReminderRow />));
    await fireEvent.press(screen.getByRole('switch', { name: /Show how I check in/ }));
    expect(listOps(db)).toHaveLength(before);
    expect(Storage.getItemSync(CHECK_IN_REMINDER_KEY)).toBe('1');
    clearGymAccountState();
    resetCheckInReminderCache();
    expect(checkInReminderOn()).toBe(true);
    await fireEvent.press(screen.getByRole('switch', { name: /Show how I check in/ }));
    expect(checkInReminderOn()).toBe(false);
    expect(listOps(db)).toHaveLength(before);
  });
});
