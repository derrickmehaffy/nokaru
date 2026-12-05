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
import { CHECK_SLED_KEY, markCheckSled } from '@/features/gyms/plates';
import { useGymChoice } from '@/state/gymChoice';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { useSession } from '@/state/session';
import { clearGymAccountState } from '../accountState';
import { saveSession } from '../data';
import { createDraft, DRAFT_KEY, saveDraft, toSessionInput, type GymDraft } from '../draft';
import { saveTrip, TRIP_KEY } from '../gymToday';
import { answerPain, createWalkDraft, planWalk, saveWalk, saveWalkDraft, walkEquipment, WALK_KEY } from '../incline';
import { inclineFeedback } from '../inclineSchema';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY, markStopSignsSeen } from '../readiness';
import { markSetupSeen, SETUP_SEEN_KEY } from '../setupSeen';
import { MUSIC_BUTTONS_KEY, musicButtonsOn, resetMusicButtonsCache, setMusicButtons } from '../musicButtons';
import { resetTickVibrateCache, setTickVibrate, TICK_VIBRATE_KEY, tickVibrateOn } from '../tickVibrate';
import { GYM_HR_AT_KEY } from '../hrRereads';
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

/**
 * Keys only device-only state uses: none may appear anywhere in a request body, nor as a
 * requested field. `notes` is checked separately: sessions and gyms have a text `notes`; the
 * readiness `notes` is an object ({ disease, joint }), and no request may carry that.
 */
const DEVICE_ONLY_KEYS = [
  'tier',
  'disease',
  'joint',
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
  'setupSeen',
  'musicButtons',
  'tickVibrate',
];

/** Device-level keys that are not account data: an account clear keeps them. */
const KEPT_KEYS = [EXACT_ASK_KEY, 'gym.notifAsked', 'gym.restNotifId'];

/** Every `notes` in a value whose value is an object (the readiness notes' shape). */
function objectNotes(v: unknown): unknown[] {
  if (Array.isArray(v)) return v.flatMap(objectNotes);
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [...(k === 'notes' && x && typeof x === 'object' ? [x] : []), ...objectNotes(x)]);
}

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
  for (const k of [TRIP_KEY, BANDS_TIP_KEY, FIRST_GYM_ASKED_KEY, DRAFT_KEY, WALK_KEY, STOP_SIGNS_SEEN_KEY, SETUP_SEEN_KEY, CHECK_IN_REMINDER_KEY, READINESS_KEY, MUSIC_BUTTONS_KEY, TICK_VIBRATE_KEY, ...KEPT_KEYS]) {
    Storage.removeItemSync(k);
  }
  resetCheckInReminderCache();
  resetMusicButtonsCache();
  resetTickVibrateCache();
  resetReadinessCache();
  useGymPickerReturn.getState().clear();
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
  setMusicButtons(true); // Music buttons on gym screens: a device preference
  setTickVibrate(false); // Vibrate when you tick a set (on by default): a device preference
  saveTrip({ gymClientId: gym.clientId, until: '2026-12-06' });
  dismissBandsTip(home.clientId);
  markFirstGymAsked();
  markStopSignsSeen();
  markSetupSeen(['leg-press', 'band-row']);
  setReadiness({ tier: 'caution', date: '2026-11-29', cleared: false, notes: { disease: false, joint: true } });
  useGymChoice.getState().set(gym.clientId, '2026-11-29');
  useGymPickerReturn.getState().start('move');
  Storage.setItemSync(GYM_HR_AT_KEY, '1796150000000'); // the heart-rate read throttle (B3)
  markCheckSled(gym.clientId); // "Check your sled weights" (#402)
  for (const k of KEPT_KEYS) Storage.setItemSync(k, k === 'gym.restNotifId' ? 'notif-1' : '1');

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
      expect(objectNotes(data)).toEqual([]);
      if (r.path.startsWith('/api/workout-sessions')) {
        // The equipment snapshot stays in the draft: a session body has no equipment at all.
        expect(keys.has('equipment')).toBe(false);
        expect(() => WorkoutSessionInput.strict().parse(data)).not.toThrow();
      } else if (r.path.startsWith('/api/gyms')) {
        expect(() => GymInput.strict().parse(data)).not.toThrow();
      }
    }
    // Nor is any of it asked for: no requested field (fields[…], filters, sort) names a device-only key.
    expect(server.requests.some((r) => Object.keys(r.query).some((q) => q.startsWith('fields')))).toBe(true);
    for (const r of server.requests) {
      for (const [q, v] of Object.entries(r.query)) {
        for (const k of [...DEVICE_ONLY_KEYS, 'equipmentSnapshot']) {
          expect({ path: r.path, q, v, k, hit: q.includes(`[${k}]`) || v.split(/[,:]/).includes(k) }).toMatchObject({ hit: false });
        }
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

  it('clearGymAccountState removes the trip, the draft, the bands-tip, first-run and setup-seen flags, the check-sled list, and keeps the check-in reminder preference', () => {
    writeDeviceOnlyState();
    const cleared = [TRIP_KEY, DRAFT_KEY, BANDS_TIP_KEY, FIRST_GYM_ASKED_KEY, WALK_KEY, STOP_SIGNS_SEEN_KEY, SETUP_SEEN_KEY, READINESS_KEY, GYM_HR_AT_KEY, CHECK_SLED_KEY];
    for (const k of cleared) expect(Storage.getItemSync(k)).not.toBeNull();
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ tier: 'caution', notes: { joint: true } });
    expect(useGymPickerReturn.getState().host).toBe('move');
    clearGymAccountState();
    for (const k of cleared) expect(Storage.getItemSync(k)).toBeNull();
    expect(useGymChoice.getState().gymClientId).toBeUndefined();
    expect(useGymPickerReturn.getState()).toMatchObject({ host: null, added: null });
    // Device-level keys (the permission asks, the scheduled rest notification) are not account data.
    expect(KEPT_KEYS.map((k) => Storage.getItemSync(k))).toEqual(['1', '1', 'notif-1']);
    // The check-in reminder is a device preference, not account data.
    expect(Storage.getItemSync(CHECK_IN_REMINDER_KEY)).toBe('1');
    resetCheckInReminderCache();
    expect(checkInReminderOn()).toBe(true);
    // So are the music buttons.
    expect(Storage.getItemSync(MUSIC_BUTTONS_KEY)).toBe('1');
    resetMusicButtonsCache();
    expect(musicButtonsOn()).toBe(true);
    // And "Vibrate when you tick a set" (turned off above: the clear doesn't turn it back on).
    expect(Storage.getItemSync(TICK_VIBRATE_KEY)).toBe('0');
    resetTickVibrateCache();
    expect(tickVibrateOn()).toBe(false);
  });

  // rekey_map is wiped the same way (it is an ordinary user table); its entries only outlive a
  // re-key after a kill mid-follow-up, which rekeyKill.test covers, so it isn't listed here.
  it('wipeTables empties gyms and incline_feedback', () => {
    writeDeviceOnlyState();
    const count = (table: string) => (db.get(sql.raw(`select count(*) as n from "${table}"`)) as { n: number }).n;
    expect(count('gyms')).toBe(2);
    expect(count('incline_feedback')).toBe(1);
    wipeTables(db, { includeOutbox: true });
    for (const table of ['gyms', 'incline_feedback', 'workout_sessions', 'outbox']) expect(count(table)).toBe(0);
  });
});
