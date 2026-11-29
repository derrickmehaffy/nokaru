/**
 * J3: the gym's device-only state (plan "Device-only versus synced state", brief §7) never
 * leaves the device. A full sync after every kind of device-only write sends only contract
 * shapes; an account clear removes the account's gym state; a table wipe empties the gym
 * tables. The Health Connect and check-in state is audited in L5.
 */
import { sql } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { GymInput, WorkoutSessionInput } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { wipeTables } from '@/data/localTables';
import { listOps } from '@/data/outbox';
import { ENTITY_PATHS, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer, type RecordedRequest } from '@/data/__tests__/fakeServer';
import { BANDS_TIP_KEY, dismissBandsTip } from '@/features/gyms/bandsTip';
import { CHECK_IN_REMINDER_KEY, checkInReminderOn, resetCheckInReminderCache, setCheckInReminder } from '@/features/gyms/checkInReminder';
import { createGym, updateGym } from '@/features/gyms/data';
import { FIRST_GYM_ASKED_KEY, markFirstGymAsked } from '@/features/gyms/firstRun';
import { useGymChoice } from '@/state/gymChoice';
import { useSession } from '@/state/session';
import { clearGymAccountState } from '../accountState';
import { saveSession } from '../data';
import { createDraft, DRAFT_KEY, saveDraft, toSessionInput, type GymDraft } from '../draft';
import { saveTrip, TRIP_KEY } from '../gymToday';
import { answerPain, createWalkDraft, planWalk, saveWalk, saveWalkDraft, walkEquipment, WALK_KEY } from '../incline';
import { inclineFeedback } from '../inclineSchema';
import { STOP_SIGNS_SEEN_KEY, markStopSignsSeen } from '../readiness';
import { pickBusy } from '../swap';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));

const NOW = Date.parse('2026-11-29T18:00:00.000Z');
const MIN = 60_000;
const NO_LAST_USED = {
  'leg-press': null,
  'chest-press': null,
  'seated-row': null,
  'lat-pulldown': null,
  'seated-leg-curl': null,
  'shoulder-press': null,
} as const;

/** Keys only device-only state uses: none may appear anywhere in a request body. */
const DEVICE_ONLY_KEYS = [
  'trip',
  'until',
  'equipmentSnapshot',
  'busy',
  'rating',
  'painOverADay',
  'bandsTip',
  'bandsTipDismissed',
  'checkInReminder',
  'firstGymAsked',
  'order',
  'skippedForSession',
];

function keysOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keysOf(x, out);
    }
  }
  return out;
}

let db: Db;
let server: FakeServer;

beforeEach(() => {
  mockUuid = 0;
  setClock(() => NOW);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
  for (const k of [TRIP_KEY, BANDS_TIP_KEY, FIRST_GYM_ASKED_KEY, DRAFT_KEY, WALK_KEY, STOP_SIGNS_SEEN_KEY, CHECK_IN_REMINDER_KEY]) {
    Storage.removeItemSync(k);
  }
  resetCheckInReminderCache();
});

afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

/** Every kind of device-only gym write, on one account. */
function writeDeviceOnlyState(): { draft: GymDraft } {
  const gym = createGym(db, { name: 'Hotel', preset: 'hotel', isDefault: true });
  const home = createGym(db, { name: 'Home', preset: 'bodyweight' });
  updateGym(db, gym.clientId, { checkIn: 'key-fob' });
  setCheckInReminder(true);
  saveTrip({ gymClientId: gym.clientId, until: '2026-12-06' });
  dismissBandsTip(home.clientId);
  markFirstGymAsked();
  markStopSignsSeen();
  useGymChoice.getState().set(gym.clientId, '2026-11-29');

  // A rated walk (week 5), then its pain answer.
  const plan = planWalk(db, { sequenceNo: 13, equipment: walkEquipment(gym), now: NOW });
  const walk = createWalkDraft({ clientId: 'd0000000-0000-4000-8000-000000000001', sequenceNo: 13, gymClientId: gym.clientId, plan, now: NOW });
  saveWalk(db, { draft: walk, rating: 'easy', now: NOW + 30 * MIN });
  answerPain(db, walk.clientId, false);
  saveWalkDraft(walk);

  // A strength session with the frozen snapshot and a busy swap (Busy: the row machine is taken).
  let draft = createDraft({
    clientId: 'e0000000-0000-4000-8000-000000000001',
    sequenceNo: 13,
    localDate: '2026-11-29',
    now: NOW,
    gym,
    lastUsed: { ...NO_LAST_USED },
    last: {},
  });
  const picked = draft.exercises['seated-row'].exercise;
  draft = pickBusy(draft, 'seated-row', 'band-row');
  if (draft.busy.length === 0) draft = { ...draft, busy: [picked ?? 'db-row'] };
  const first = draft.exercises['chest-press'];
  draft = {
    ...draft,
    exercises: {
      ...draft.exercises,
      'chest-press': { ...first, weightText: '40', sets: first.sets.map((s, i) => (i === 0 ? { ...s, done: true } : s)) },
    },
  };
  saveDraft(draft);
  saveSession(db, toSessionInput(draft, NOW + 50 * MIN));
  return { draft };
}

const bodies = (reqs: RecordedRequest[]) => reqs.filter((r) => r.body).map((r) => ({ r, data: r.body!.data }));

describe('device-only gym state', () => {
  it('device-only state never reaches the server', async () => {
    const { draft } = writeDeviceOnlyState();
    expect(draft.busy.length).toBeGreaterThan(0);
    await syncAll(db, server.api);
    expect(listOps(db)).toHaveLength(0);

    const sent = bodies(server.requests);
    expect(sent.some(({ r }) => r.path.startsWith('/api/gyms'))).toBe(true);
    expect(sent.some(({ r }) => r.path.startsWith('/api/workout-sessions'))).toBe(true);
    for (const { r, data } of sent) {
      const keys = keysOf(data);
      for (const k of DEVICE_ONLY_KEYS) expect({ path: r.path, has: k, found: keys.has(k) }).toEqual({ path: r.path, has: k, found: false });
      if (r.path.startsWith('/api/workout-sessions')) {
        // The equipment snapshot stays in the draft: a session body has no equipment at all.
        expect(keys.has('equipment')).toBe(false);
        expect(() => WorkoutSessionInput.strict().parse(data)).not.toThrow();
      } else if (r.path.startsWith('/api/gyms')) {
        expect(() => GymInput.strict().parse(data)).not.toThrow();
      }
    }
    // The walk's rating and pain answer stay in incline_feedback.
    const fb = db.select().from(inclineFeedback).all();
    expect(fb).toHaveLength(1);
    expect(fb[0]).toMatchObject({ rating: 'easy', painOverADay: false });
    const walkBody = sent.find(({ data }) => data.clientId === 'd0000000-0000-4000-8000-000000000001');
    expect(walkBody?.data.cardio).toEqual([expect.objectContaining({ kind: 'incline_walk' })]);
  });

  it('no request targets a path other than the ENTITY_PATHS types, auth and health', async () => {
    writeDeviceOnlyState();
    await syncAll(db, server.api);
    const types = Object.values(ENTITY_PATHS).join('|');
    const allowed = new RegExp(`^/api/((${types})(/[^/]+)?|auth/.*|me(/.*)?|health)$`);
    expect(server.requests.length).toBeGreaterThan(0);
    for (const r of server.requests) expect(r.path).toMatch(allowed);
  });

  it('clearGymAccountState removes the trip, the draft, the bands-tip and first-run flags, and keeps the check-in reminder preference', () => {
    writeDeviceOnlyState();
    for (const k of [TRIP_KEY, DRAFT_KEY, BANDS_TIP_KEY, FIRST_GYM_ASKED_KEY, WALK_KEY, STOP_SIGNS_SEEN_KEY]) {
      expect(Storage.getItemSync(k)).not.toBeNull();
    }
    clearGymAccountState();
    for (const k of [TRIP_KEY, DRAFT_KEY, BANDS_TIP_KEY, FIRST_GYM_ASKED_KEY, WALK_KEY, STOP_SIGNS_SEEN_KEY]) {
      expect(Storage.getItemSync(k)).toBeNull();
    }
    expect(useGymChoice.getState().gymClientId).toBeUndefined();
    // The check-in reminder is a device preference, not account data.
    expect(Storage.getItemSync(CHECK_IN_REMINDER_KEY)).toBe('1');
    resetCheckInReminderCache();
    expect(checkInReminderOn()).toBe(true);
  });

  it('wipeTables empties gyms and incline_feedback', () => {
    writeDeviceOnlyState();
    const count = (table: string) => (db.get(sql.raw(`select count(*) as n from "${table}"`)) as { n: number }).n;
    expect(count('gyms')).toBe(2);
    expect(count('incline_feedback')).toBe(1);
    wipeTables(db, { includeOutbox: true });
    for (const table of ['gyms', 'incline_feedback', 'workout_sessions', 'rekey_map', 'outbox']) expect(count(table)).toBe(0);
  });
});
