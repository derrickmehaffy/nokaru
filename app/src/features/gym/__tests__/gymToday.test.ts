/**
 * Which gym today (task G1; brief §3.1, §6.2, §7): the pre-selection order, the
 * device-only trip and the "This session" pick.
 */
import Storage from 'expo-sqlite/kv-store';
import { eq } from 'drizzle-orm';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { syncState } from '@/data/schema';
import { pull, resetSyncRuntime } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { BANDS_TIP_KEY, dismissBandsTip } from '@/features/gyms/bandsTip';
import { createGym, deleteGym, lastUsedAt, listGyms } from '@/features/gyms/data';
import { gyms, type GymRow } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { useSession } from '@/state/session';
import { clearGymAccountState } from '../accountState';
import { saveSession } from '../data';
import {
  activeTrip,
  defaultTripUntil,
  gymForSession,
  loadTrip,
  preselectGym,
  saveTrip,
  TRIP_KEY,
  type Trip,
} from '../gymToday';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const TODAY = '2026-11-29';
const UUID = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let clockMs: number;
let db: Db;

beforeEach(() => {
  clockMs = Date.parse('2026-11-29T12:00:00.000Z');
  setClock(() => clockMs);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  Storage.removeItemSync(TRIP_KEY);
  Storage.removeItemSync(BANDS_TIP_KEY);
  useGymChoice.getState().clear();
});

afterEach(() => {
  setClock(null);
  Storage.removeItemSync(TRIP_KEY);
});

const addGym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}) => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', ...over });
};

/** A finished session at a gym (by its clientId), started at `at`. */
function sessionAt(n: number, gym: GymRow | null, at: string) {
  saveSession(db, {
    clientId: UUID(n),
    localDate: at.slice(0, 10),
    startedAt: at,
    endedAt: at,
    sequenceNo: n,
    sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 50, unit: 'lb', reps: 10, done: true }],
    cardio: [],
    gymId: gym?.clientId ?? null,
  });
}

const pre = (trip: Trip | null = null, today = TODAY) =>
  preselectGym({ gyms: listGyms(db), trip, today, lastUsedAt: lastUsedAt(db) });

describe('pre-selection', () => {
  it('pre-selection order: active trip, then default, then most recently used, then none', () => {
    expect(pre()).toBeNull();

    const a = addGym('Alpha', { isDefault: false });
    const b = addGym('Bravo', { isDefault: false });
    const c = addGym('Charlie', { isDefault: false });
    // No default, no trip, no history: none.
    expect(pre()).toBeNull();

    // Most recently used.
    sessionAt(1, a, '2026-11-20T10:00:00.000Z');
    sessionAt(2, b, '2026-11-25T10:00:00.000Z');
    expect(pre()?.name).toBe('Bravo');

    // The default beats the most recently used.
    db.update(gyms).set({ isDefault: true }).where(eq(gyms.clientId, c.clientId)).run();
    expect(pre()?.name).toBe('Charlie');

    // An active trip beats the default.
    expect(pre({ gymClientId: a.clientId, until: '2026-12-01' })?.name).toBe('Alpha');
  });

  it('a trip is active on its until date and ends the day after', () => {
    const trip = { gymClientId: UUID(1), until: '2026-12-01' };
    expect(activeTrip(trip, '2026-11-29')).toEqual(trip);
    expect(activeTrip(trip, '2026-12-01')).toEqual(trip);
    expect(activeTrip(trip, '2026-12-02')).toBeNull();
    expect(activeTrip(null, TODAY)).toBeNull();

    const a = addGym('Alpha');
    const hotel = addGym('Hotel', { preset: 'hotel' });
    const t = { gymClientId: hotel.clientId, until: '2026-12-01' };
    expect(pre(t, '2026-12-01')?.clientId).toBe(hotel.clientId);
    expect(pre(t, '2026-12-02')?.clientId).toBe(a.clientId);
  });

  it('a trip to a deleted gym is cleared', () => {
    addGym('Alpha');
    const hotel = addGym('Hotel', { preset: 'hotel' });
    saveTrip({ gymClientId: hotel.clientId, until: '2026-12-01' });

    // A trip naming a gym that isn't live is never pre-selected (a pull may tombstone it).
    db.update(gyms).set({ deletedAt: '2026-11-29T12:00:00.000Z' }).where(eq(gyms.clientId, hotel.clientId)).run();
    expect(pre(loadTrip())?.name).toBe('Alpha');
    db.update(gyms).set({ deletedAt: null }).where(eq(gyms.clientId, hotel.clientId)).run();

    // Deleting the gym clears its trip.
    deleteGym(db, hotel.clientId);
    expect(loadTrip()).toBeNull();
    expect(Storage.getItemSync(TRIP_KEY)).toBeNull();
  });

  it('deleting another gym keeps the trip', () => {
    const a = addGym('Alpha');
    const hotel = addGym('Hotel', { preset: 'hotel' });
    saveTrip({ gymClientId: hotel.clientId, until: '2026-12-01' });
    deleteGym(db, a.clientId);
    expect(loadTrip()).toEqual({ gymClientId: hotel.clientId, until: '2026-12-01' });
  });

  it('"Until" defaults to 7 days from today', () => {
    expect(defaultTripUntil('2026-11-29')).toBe('2026-12-06');
    expect(defaultTripUntil('2026-12-28')).toBe('2027-01-04');
    expect(defaultTripUntil('2028-02-25')).toBe('2028-03-03');
    // Across a DST change the date still moves by 7 calendar days (no clock arithmetic).
    expect(defaultTripUntil('2026-03-05')).toBe('2026-03-12');
    expect(defaultTripUntil('2026-10-29')).toBe('2026-11-05');
  });

  it('a "This session" pick wins over the pre-selection until the session starts', () => {
    const a = addGym('Alpha');
    const hotel = addGym('Hotel', { preset: 'hotel' });
    const choose = () => gymForSession(db, TODAY);
    expect(choose()?.clientId).toBe(a.clientId);

    useGymChoice.getState().set(hotel.clientId, TODAY);
    expect(choose()?.clientId).toBe(hotel.clientId);
    // It also beats a trip.
    saveTrip({ gymClientId: a.clientId, until: '2026-12-01' });
    expect(choose()?.clientId).toBe(hotel.clientId);

    // "No gym set" is a pick too.
    useGymChoice.getState().set(null, TODAY);
    expect(choose()).toBeNull();

    // A pick from another day no longer applies.
    useGymChoice.getState().set(hotel.clientId, '2026-11-28');
    expect(choose()?.clientId).toBe(a.clientId);

    // A pick of a gym that is gone falls back to the pre-selection.
    useGymChoice.getState().set(UUID(99), TODAY);
    expect(choose()?.clientId).toBe(a.clientId);

    // Once the session starts the pick is consumed.
    useGymChoice.getState().set(hotel.clientId, TODAY);
    useGymChoice.getState().clear();
    expect(useGymChoice.getState().gymClientId).toBeUndefined();
    expect(choose()?.clientId).toBe(a.clientId);
  });

  it('the trip lives only in device storage: setting it writes no outbox op', () => {
    const hotel = addGym('Hotel', { preset: 'hotel' });
    const before = listOps(db).length;
    const updatedAt = db.select().from(gyms).where(eq(gyms.clientId, hotel.clientId)).get()!.updatedAt;
    saveTrip({ gymClientId: hotel.clientId, until: '2026-12-06' });
    expect(JSON.parse(Storage.getItemSync(TRIP_KEY)!)).toEqual({ gymClientId: hotel.clientId, until: '2026-12-06' });
    expect(loadTrip()).toEqual({ gymClientId: hotel.clientId, until: '2026-12-06' });
    saveTrip(null);
    expect(loadTrip()).toBeNull();
    expect(listOps(db)).toHaveLength(before);
    expect(db.select().from(gyms).where(eq(gyms.clientId, hotel.clientId)).get()!.updatedAt).toBe(updatedAt);
  });

  it('a stored trip that is not a trip reads as none', () => {
    for (const raw of ['nope', '{}', '{"gymClientId":1,"until":"2026-12-01"}', '{"gymClientId":"x","until":"soon"}', 'null']) {
      Storage.setItemSync(TRIP_KEY, raw);
      expect(loadTrip()).toBeNull();
    }
  });

  it('clearGymAccountState removes the trip', () => {
    const hotel = addGym('Hotel', { preset: 'hotel' });
    saveTrip({ gymClientId: hotel.clientId, until: '2026-12-06' });
    dismissBandsTip(hotel.clientId);
    useGymChoice.getState().set(hotel.clientId, TODAY);
    clearGymAccountState();
    expect(Storage.getItemSync(TRIP_KEY)).toBeNull();
    expect(Storage.getItemSync(BANDS_TIP_KEY)).toBeNull();
    expect(useGymChoice.getState()).toMatchObject({ gymClientId: undefined, forDate: null });
  });

  it('a pulled default from another device changes the pre-selection on the next read', async () => {
    db.delete(syncState).run();
    const server = createFakeServer();
    server.seed('gyms', { clientId: UUID(1), name: 'Home', preset: 'big-box', equipment: {}, isDefault: true });
    const office = server.seed('gyms', { clientId: UUID(2), name: 'Office', preset: 'big-box', equipment: {}, isDefault: false });
    await pull(db, server.api, 'gyms');
    expect(gymForSession(db, TODAY)?.name).toBe('Home');

    server.edit('gyms', office.documentId, { isDefault: true });
    await pull(db, server.api, 'gyms');
    expect(gymForSession(db, TODAY)?.name).toBe('Office');
    expect(server.violations).toEqual([]);
  });
});
