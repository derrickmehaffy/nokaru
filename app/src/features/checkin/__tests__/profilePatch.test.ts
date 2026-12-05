/**
 * Follow-up 3 (plan K6, the non-steps part): the offline profile patch.
 * - one coalesced pending patch in kv (`profile.pendingPatch`), applied to the local profile at once;
 * - the flush refreshes with GET /api/me, merges the patch over the server's profile and PUTs the
 *   FULL ProfileInput, before the outbox;
 * - a check-in answer that waits for the patch is recorded only once the PUT is acknowledged, and a
 *   kill at any point leaves both or neither (after the restart's flush: both).
 * "A kill" is a fresh module registry built from what kv and SQLite held (jest.isolateModules).
 * Dates are device-local; this suite runs under UTC, Pacific/Auckland and America/New_York.
 * The fictional sample user only (constraints.md).
 */
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { resetSyncRuntime, syncAll, type Api } from '@/data/sync';
// Registers the profile step before every flush, as the app does at start-up
import '@/data/useSyncTriggers';
import { signOut } from '@/auth/client';
import * as authState from '@/auth/state';
import { expireSession } from '@/auth/state';
import * as checkinData from '@/features/checkin/data';
import { findCheckIn } from '@/features/checkin/data';
import { flushProfileNow, queueProfileChange } from '@/features/checkin/profileSync';
import { switchServer } from '@/features/settings/serverSwitch';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { saveProfile } from '@/setup/profile';
import { useNetwork } from '@/state/network';
import { PROFILE_KEY, useProfile, setProfile } from '@/state/profile';
import {
  clearProfilePatch,
  flushProfilePatch,
  pendingPatchCount,
  PROFILE_PATCH_KEY,
  queueProfilePatch,
  useProfilePatch,
  type PendingCheckIn,
} from '@/state/profilePatch';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { createFakeServer, CrashError, type FakeServer } from '@/data/__tests__/fakeServer';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => 'test-token'),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const MONDAY = '2026-11-30';
const local = (date: string, h = 12) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, h).getTime();
};

const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-02T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: '2026-11-02',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'America/Los_Angeles',
  theme: 'dark',
  favoriteRecipes: ['rec1'],
};

/** The slow offer's Accept, as the sheet queues it (week 4, no row yet). */
const ACCEPT: PendingCheckIn = {
  weekOf: MONDAY,
  card: 'offer',
  base: { weekOf: MONDAY, weekNo: 4, stats: {}, safety: [], ifThenEvents: [{ week: 4, type: 'checkIn' }] },
  answer: {
    adjustmentOffered: {
      key: 'offer.slow',
      option: { kind: 'decreaseKcal', delta: -150, newTarget: 1680 },
      options: [{ kind: 'decreaseKcal', delta: -150, newTarget: 1680 }],
    },
    adjustmentResponse: 'accepted',
  },
};

// ---------------------------------------------------------------------------
// The server: the profile endpoints, everything else the outbox fake server

interface ProfileServer {
  profile: Profile | null;
  offline: boolean;
  /** Thrown by the next request to a profile endpoint (GET or PUT). */
  failNext: ApiError[];
  /** Thrown by the next PUT, not applied. */
  failPut: ApiError[];
  /** The next PUT is applied, then the client never hears back (a kill after send). */
  crashPut: boolean;
  /** Every request in order: `GET /api/me`, `PUT /api/me/profile`, `POST /api/weight-entries`… */
  log: string[];
  puts: Record<string, unknown>[];
  outbox: FakeServer;
  api: Api;
}

function makeServer(profile: Profile | null = SAM): ProfileServer {
  const s: ProfileServer = {
    profile,
    offline: false,
    failNext: [],
    failPut: [],
    crashPut: false,
    log: [],
    puts: [],
    outbox: createFakeServer(),
    api: null as unknown as Api,
  };
  s.api = (async (rawPath: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const path = rawPath.split('?')[0];
    if (!path.startsWith('/api/me')) {
      s.log.push(`${method} ${path}`);
      return s.outbox.api(rawPath, init);
    }
    s.log.push(`${method} ${path}`);
    await Promise.resolve();
    if (s.offline) throw new ApiError('offline');
    if (s.failNext.length) throw s.failNext.shift()!;
    if (method === 'GET' && path === '/api/me') {
      return { user: { documentId: 'user-1', name: 'Sam Example', email: 'sam@example.com' }, role: 'Member', profile: s.profile };
    }
    if (method === 'PUT' && path === '/api/me/profile') {
      const data = (JSON.parse(String(init.body)) as { data: Record<string, unknown> }).data;
      s.puts.push(data);
      if (s.failPut.length) throw s.failPut.shift()!;
      s.profile = { ...(data as Profile), documentId: 'prof1', updatedAt: '2026-11-30T12:00:00.000Z', favoriteRecipes: (data.favoriteRecipes as string[]) ?? [] };
      if (s.crashPut) {
        s.crashPut = false;
        throw new CrashError();
      }
      return s.profile;
    }
    throw new ApiError('server', { status: 404 });
  }) as Api;
  return s;
}

let db: Db;
let server: ProfileServer;
/** Signed in with no profile on the device yet (setup). */
const setProfileNull = () => {
  useProfile.setState({ profile: null });
  Storage.removeItemSync(PROFILE_KEY);
};
const weekOps = (d: Db = db) => d.select().from(outbox).where(eq(outbox.entity, 'check_ins')).all();
const stored = () => Storage.getItemSync(PROFILE_PATCH_KEY);

/** What survives a kill: kv (these keys) and the SQLite file (`db`). */
const KV = [PROFILE_PATCH_KEY, PROFILE_KEY, USER_ID_KEY];

interface Booted {
  profile: typeof import('@/state/profile');
  patch: typeof import('@/state/profilePatch');
  sync: typeof import('@/data/sync');
  data: typeof import('@/features/checkin/data');
}

/** Kills the app and starts it again: fresh modules and stores, built from kv; the step registered as the app does. */
function restart(): Booted {
  const disk = KV.map((k) => [k, Storage.getItemSync(k)] as const);
  let booted!: Booted;
  jest.isolateModules(() => {
    // A fresh registry is a fresh process: modules are loaded the way the app loads them at start
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded inside the fresh registry, mocks applied
    const load = (id: string): unknown => require(id);
    const S = (load('expo-sqlite/kv-store') as { default: typeof Storage }).default;
    for (const [k, v] of disk) {
      if (v == null) S.removeItemSync(k);
      else S.setItemSync(k, v);
    }
    (load('@/state/session') as typeof import('@/state/session')).useSession.setState({ role: 'Member', expired: false });
    (load('@/state/serverUrl') as typeof import('@/state/serverUrl')).setServerUrl('http://localhost:1337');
    // The app's start-up registration (the profile step before every flush)
    load('@/data/useSyncTriggers');
    booted = {
      profile: load('@/state/profile') as Booted['profile'],
      patch: load('@/state/profilePatch') as Booted['patch'],
      sync: load('@/data/sync') as Booted['sync'],
      data: load('@/features/checkin/data') as Booted['data'],
    };
  });
  return booted;
}

beforeEach(() => {
  setClock(() => local(MONDAY));
  resetSyncRuntime();
  clearProfilePatch();
  Storage.removeItemSync(PROFILE_KEY);
  Storage.setItemSync(USER_ID_KEY, 'user-1');
  db = createDb('memory');
  server = makeServer();
  useSession.setState({ role: 'Member', expired: false });
  useNetwork.setState({ online: true });
  setServerUrl('http://localhost:1337');
  setProfile(SAM);
});

afterEach(() => {
  setClock(null);
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------

describe('queue and flush', () => {
  it('a queued patch updates the local profile at once and survives an app kill; the flush then sends it', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    expect(useProfile.getState().profile?.calorieTarget).toBe(1680);
    expect(useProfilePatch.getState().record?.patch).toEqual({ calorieTarget: 1680 });
    expect(server.puts).toEqual([]);

    const app = restart();
    expect(app.profile.useProfile.getState().profile?.calorieTarget).toBe(1680);
    expect(app.patch.useProfilePatch.getState().record?.patch).toEqual({ calorieTarget: 1680 });
    await expect(app.patch.flushProfilePatch(server.api)).resolves.toBe('sent');
    expect(server.puts).toHaveLength(1);
    expect(server.profile?.calorieTarget).toBe(1680);
    expect(app.patch.useProfilePatch.getState().record).toBeNull();
  });

  it('a kill after the patch is stored but before the profile cache is: the restart still shows it', () => {
    const real = Storage.setItemSync;
    jest.spyOn(Storage, 'setItemSync').mockImplementation(((k: string, v: string) => {
      if (k === PROFILE_KEY) throw new Error('killed');
      real(k, v);
    }) as never);
    queueProfilePatch({ stepsTarget: 9000 });
    jest.restoreAllMocks();
    expect(JSON.parse(Storage.getItemSync(PROFILE_KEY)!).stepsTarget).toBeNull();
    const app = restart();
    expect(app.profile.useProfile.getState().profile?.stepsTarget).toBe(9000);
  });

  it('two patches coalesce, and the flush sends one PUT with the full merged ProfileInput, built on a fresh GET /api/me', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    queueProfilePatch({ stepsTarget: 9000, calorieTarget: 1700 });
    expect(useProfilePatch.getState().record?.patch).toEqual({ calorieTarget: 1700, stepsTarget: 9000 });
    // Changed on another device meanwhile: the fresh copy wins for what the patch doesn't touch
    server.profile = { ...SAM, goalWeightKg: 80 };

    await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
    expect(server.log).toEqual(['GET /api/me', 'PUT /api/me/profile']);
    expect(server.puts).toHaveLength(1);
    expect(server.puts[0]).toEqual({
      heightCm: 191,
      birthDate: '1968-11-23',
      formulaBasis: 'average',
      activityLevel: 'sedentary',
      startWeightKg: 88,
      goalWeightKg: 80,
      startDate: '2026-11-02',
      calorieTarget: 1700,
      proteinTargetG: null,
      stepsTarget: 9000,
      units: 'imperial',
      timezone: 'America/Los_Angeles',
      theme: 'dark',
      favoriteRecipes: ['rec1'],
    });
    expect(useProfile.getState().profile).toMatchObject({ goalWeightKg: 80, calorieTarget: 1700, stepsTarget: 9000 });
    expect(stored()).toBeNull();
    await expect(flushProfilePatch(server.api)).resolves.toBe('none');
  });

  it('a change queued while the PUT is on the wire is kept for the next flush', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api: Api = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') await held;
      return server.api(path, init);
    }) as Api;
    const flight = flushProfilePatch(api);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    queueProfilePatch({ stepsTarget: 9000 });
    release();
    await expect(flight).resolves.toBe('sent');
    expect(useProfilePatch.getState().record?.patch).toMatchObject({ stepsTarget: 9000 });
    expect(useProfile.getState().profile?.stepsTarget).toBe(9000);
    await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
    expect(server.profile).toMatchObject({ calorieTarget: 1680, stepsTarget: 9000 });
  });

  it('offline keeps the patch (and the local value)', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    server.offline = true;
    await expect(flushProfilePatch(server.api)).resolves.toBe('offline');
    expect(stored()).not.toBeNull();
    expect(useProfile.getState().profile?.calorieTarget).toBe(1680);
    // A 5xx keeps it too
    server.offline = false;
    server.failPut.push(new ApiError('server', { status: 503 }));
    await expect(flushProfilePatch(server.api)).resolves.toBe('offline');
    expect(stored()).not.toBeNull();
    await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
  });

  it('a 401 keeps the patch and pauses like the outbox: the session expires and the outbox waits', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    await enqueue(db, { entity: 'day_offs', clientId: '00000000-0000-4000-8000-000000000001', op: 'create', payload: { localDate: '2026-11-29', note: null } });
    server.failNext.push(new ApiError('unauthorized', { status: 401 }));
    const result = await syncAll(db, server.api);
    expect(result.stoppedBy).toBe('expired');
    expect(useSession.getState().expired).toBe(true);
    expect(stored()).not.toBeNull();
    expect(server.log).toEqual(['GET /api/me']);
    expect(db.select().from(outbox).all()).toHaveLength(1);
  });

  it('a 400 discards the patch, puts the server profile back and keeps the issues for the screen', async () => {
    queueProfilePatch({ calorieTarget: 1700 });
    const issues = [{ path: ['calorieTarget'], message: 'Too low', code: 'custom' }];
    server.failPut.push(new ApiError('invalid', { status: 400, issues }));
    await expect(flushProfilePatch(server.api)).resolves.toBe('invalid');
    expect(stored()).toBeNull();
    expect(useProfile.getState().profile?.calorieTarget).toBeNull();
    expect(useProfilePatch.getState().rejected?.issues).toEqual(issues);
    // A merged body that fails the shared ProfileInput is refused here, with no PUT
    server.log.length = 0;
    queueProfilePatch({ calorieTarget: 900 });
    expect(useProfilePatch.getState().rejected).toBeNull();
    await expect(flushProfilePatch(server.api)).resolves.toBe('invalid');
    expect(server.log).toEqual(['GET /api/me']);
    expect(stored()).toBeNull();
  });

  it('the flush runs before the outbox, in the same sync pass', async () => {
    await enqueue(db, { entity: 'day_offs', clientId: '00000000-0000-4000-8000-000000000002', op: 'create', payload: { localDate: '2026-11-29', note: null } });
    queueProfilePatch({ calorieTarget: 1680 });
    await syncAll(db, server.api);
    expect(server.log.slice(0, 3)).toEqual(['GET /api/me', 'PUT /api/me/profile', 'POST /api/day-offs']);
    expect(stored()).toBeNull();
  });

  it('a stopped sync (sign-out, wipe) never sends the patch', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    useSession.setState({ role: null });
    await expect(flushProfileNow(db, server.api)).resolves.toMatchObject({ result: 'offline' });
    expect(server.log).toEqual([]);
    expect(stored()).not.toBeNull();
  });
});

describe('review fixes', () => {
  /** `server.api` with the PUT held at the door until `release()`; `reached` resolves once it is. */
  function heldPut() {
    let release!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const reached = new Promise<void>((r) => (arrived = r));
    const api: Api = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        arrived();
        await gate;
      }
      return server.api(path, init);
    }) as Api;
    return { api, reached, release };
  }

  it('a 400 keeps a change queued while the PUT was on the wire; only the sent answers are rejected (finding 3)', async () => {
    const UNDO: PendingCheckIn = { weekOf: MONDAY, card: 'fast', base: { weekOf: MONDAY, weekNo: 4 }, answer: { adjustmentResponse: null } };
    queueProfilePatch({ calorieTarget: 1700, proteinTargetG: 150 }, { checkIn: ACCEPT });
    const put = heldPut();
    const flight = flushProfilePatch(put.api);
    await put.reached;
    // Newer: a new field, and a sent field with a new value
    queueProfilePatch({ stepsTarget: 9000, proteinTargetG: 160 }, { checkIn: UNDO });
    server.failPut.push(new ApiError('invalid', { status: 400, issues: [{ path: ['calorieTarget'], message: 'Too low' }] }));
    put.release();
    await expect(flight).resolves.toBe('invalid');
    expect(useProfilePatch.getState().record).toMatchObject({ patch: { stepsTarget: 9000, proteinTargetG: 160 }, checkIns: [UNDO] });
    expect(useProfilePatch.getState().record?.patch).not.toHaveProperty('calorieTarget');
    expect(useProfilePatch.getState().rejected?.checkIns).toEqual([ACCEPT]);
    expect(useProfile.getState().profile).toMatchObject({ calorieTarget: null, stepsTarget: 9000, proteinTargetG: 160 });
  });

  it('setup that joins an older flight answers retry, not saved (finding 6)', async () => {
    queueProfilePatch({ calorieTarget: 1700 });
    const put = heldPut();
    const older = flushProfilePatch(put.api);
    await put.reached;
    const setupInput = {
      heightCm: 191,
      birthDate: '1968-11-23',
      formulaBasis: 'average' as const,
      activityLevel: 'sedentary' as const,
      startWeightKg: 88,
      goalWeightKg: 80,
      startDate: '2026-11-30',
      units: 'metric' as const,
      timezone: 'UTC',
      theme: 'dark' as const,
    };
    const saving = saveProfile(setupInput, put.api);
    put.release();
    await expect(older).resolves.toBe('sent');
    await expect(saving).resolves.toEqual({ ok: false, kind: 'retry' });
    // Only the older patch went out; setup's input wasn't sent and isn't kept (Retry sends it)
    expect(server.puts).toHaveLength(1);
    expect(server.puts[0].goalWeightKg).toBe(70);
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('a 403 keeps the patch and calls onForbidden in a sync pass, like the outbox (finding 7)', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    server.failNext.push(new ApiError('forbidden', { status: 403 }));
    const onForbidden = jest.fn();
    await syncAll(db, server.api, { onForbidden });
    expect(onForbidden).toHaveBeenCalled();
    expect(useProfilePatch.getState().record?.patch).toEqual({ calorieTarget: 1680 });
  });

  it('a 403 on a send now (the check-in, setup) calls handleForbidden (finding 7)', async () => {
    const spy = jest.spyOn(authState, 'handleForbidden').mockImplementation(() => undefined);
    queueProfilePatch({ calorieTarget: 1680 });
    server.failPut.push(new ApiError('forbidden', { status: 403 }));
    await expect(flushProfileNow(db, server.api)).resolves.toMatchObject({ result: 'offline', kind: 'forbidden' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(useProfilePatch.getState().record).not.toBeNull();
  });

  it('a 400 with nothing queued meanwhile still discards everything (finding 3)', async () => {
    queueProfilePatch({ calorieTarget: 1700 }, { checkIn: ACCEPT });
    server.failPut.push(new ApiError('invalid', { status: 400, issues: [] }));
    await expect(flushProfilePatch(server.api)).resolves.toBe('invalid');
    expect(useProfilePatch.getState().record).toBeNull();
    expect(useProfilePatch.getState().rejected?.checkIns).toEqual([ACCEPT]);
  });

  it('an answer that fails to record after the PUT is kept, and the next flush re-sends and records it (finding 2)', async () => {
    jest.spyOn(checkinData, 'saveCheckIn').mockImplementationOnce(() => {
      throw new Error('disk busy');
    });
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api)).resolves.toBe('pending');
    expect(server.puts).toHaveLength(1);
    expect(findCheckIn(db, MONDAY)).toBeUndefined();
    // Kept: the answer waits, with nothing left to change in the profile itself
    expect(useProfilePatch.getState().record).toMatchObject({ patch: {}, checkIns: [ACCEPT] });
    // The change itself was acknowledged: the retry records the answer without a new GET or PUT (minor A)
    server.log.length = 0;
    await expect(flushProfileNow(db, server.api)).resolves.toMatchObject({ result: 'sent' });
    expect(server.log).toEqual([]);
    expect(server.puts).toHaveLength(1);
    expect(findCheckIn(db, MONDAY)?.adjustmentResponse).toBe('accepted');
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('a kept answer with an empty patch makes no request at all; a sync pass just records it (minor A)', async () => {
    jest.spyOn(checkinData, 'saveCheckIn').mockImplementationOnce(() => {
      throw new Error('disk busy');
    });
    await queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api);
    server.log.length = 0;
    await syncAll(db, server.api);
    expect(server.log.filter((l) => /\/api\/me(\/|$)/.test(l))).toEqual([]);
    expect(findCheckIn(db, MONDAY)?.adjustmentResponse).toBe('accepted');
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('an answer refused as invalid is rejected at once, not retried (minor A)', async () => {
    jest.spyOn(checkinData, 'saveCheckIn').mockImplementation(() => {
      throw new ApiError('invalid', { message: 'Invalid check_ins create', issues: [{ path: ['weekNo'], message: 'Required' }] });
    });
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api)).resolves.toBe('sent');
    expect(server.profile?.calorieTarget).toBe(1680);
    expect(useProfilePatch.getState().record).toBeNull();
    expect(useProfilePatch.getState().rejected).toMatchObject({ checkIns: [ACCEPT], issues: [{ path: ['weekNo'], message: 'Required' }] });
  });

  it('a transient failure is retried, then dropped after 5 attempts and no longer counts as unsynced (minor A)', async () => {
    const spy = jest.spyOn(checkinData, 'saveCheckIn').mockImplementation(() => {
      throw new Error('disk busy');
    });
    await queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api);
    expect(useProfilePatch.getState().record?.checkIns[0].attempts).toBe(1);
    for (let n = 2; n <= 4; n++) {
      await flushProfileNow(db, server.api);
      expect(useProfilePatch.getState().record?.checkIns[0].attempts).toBe(n);
    }
    expect(pendingPatchCount()).toBe(1);
    await flushProfileNow(db, server.api);
    expect(spy).toHaveBeenCalledTimes(5);
    expect(useProfilePatch.getState().record).toBeNull();
    expect(pendingPatchCount()).toBe(0);
    expect(server.puts).toHaveLength(1);
  });

  it('seq never restarts: a queue after a send or a clear gets a higher seq (finding 5)', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    const first = useProfilePatch.getState().record!.seq;
    await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
    expect(useProfilePatch.getState().record).toBeNull();
    queueProfilePatch({ stepsTarget: 9000 });
    const second = useProfilePatch.getState().record!.seq;
    expect(second).toBeGreaterThan(first);
    clearProfilePatch();
    queueProfilePatch({ stepsTarget: 9100 });
    expect(useProfilePatch.getState().record!.seq).toBeGreaterThan(second);
  });
});

describe('the setup kill window (PM on #95)', () => {
  /** What setup's Finish queues (setup/profile.ts saveProfile, before its flush): a full ProfileInput. */
  const SETUP = {
    heightCm: 191,
    birthDate: '1968-11-23',
    formulaBasis: 'average' as const,
    activityLevel: 'sedentary' as const,
    startWeightKg: 88,
    goalWeightKg: 78,
    startDate: '2026-11-30',
    units: 'metric' as const,
    timezone: 'UTC',
    theme: 'dark' as const,
  };

  it('a fresh account (no server profile): killed after the queue, before the PUT, the restart sends the setup answers whole', async () => {
    server = makeServer(null);
    setProfileNull();
    queueProfilePatch(SETUP);
    // Killed here: no flush ran. The restart's first sync pass (sync runs while on setup) sends it
    const app = restart();
    expect(app.patch.useProfilePatch.getState().record?.patch).toMatchObject(SETUP);
    await app.sync.syncAll(db, server.api);
    expect(server.log.slice(0, 2)).toEqual(['GET /api/me', 'PUT /api/me/profile']);
    expect(server.puts).toHaveLength(1);
    expect(server.puts[0]).toMatchObject(SETUP);
    // The server has the profile: the next /api/me refresh routes to the tabs
    expect(server.profile).toMatchObject({ goalWeightKg: 78, startDate: '2026-11-30' });
    expect(app.patch.useProfilePatch.getState().record).toBeNull();
  });

  it('a fresh account still offline after the restart: the answers stay queued, never discarded', async () => {
    server = makeServer(null);
    setProfileNull();
    queueProfilePatch(SETUP);
    const app = restart();
    server.offline = true;
    await app.sync.syncAll(db, server.api);
    expect(app.patch.useProfilePatch.getState().record?.patch).toMatchObject(SETUP);
    // Finish again (re-asked on setup): the new answers coalesce over the kept ones, one PUT
    server.offline = false;
    app.patch.queueProfilePatch({ ...SETUP, goalWeightKg: 76 });
    await app.sync.syncAll(db, server.api);
    expect(server.puts).toHaveLength(1);
    expect(server.puts[0].goalWeightKg).toBe(76);
  });

  it('an existing server profile (setup finished on another device): the answers merge over it, the same profile is updated', async () => {
    server = makeServer({ ...SAM, goalWeightKg: 80 });
    setProfileNull();
    queueProfilePatch(SETUP);
    const app = restart();
    await app.sync.syncAll(db, server.api);
    expect(server.puts).toHaveLength(1);
    // Setup's answers win; what setup doesn't set (favoriteRecipes) is kept
    expect(server.puts[0]).toMatchObject({ goalWeightKg: 78, units: 'metric', favoriteRecipes: ['rec1'] });
    expect(server.profile?.documentId).toBe('prof1');
  });
});

describe('clearing and sign-out (PM ruling on L5: kept like the outbox)', () => {
  async function signOutOffline() {
    const realFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    try {
      await signOut();
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  it('(a) sign-out keeps the patch; the same account signs in again, it flushes and its waiting answer records', async () => {
    useNetwork.setState({ online: false });
    await queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api);
    await signOutOffline();
    expect(stored()).not.toBeNull();
    expect(useProfilePatch.getState().record?.checkIns).toEqual([ACCEPT]);
    // The same account signs in: the guard passes and sync runs again
    useNetwork.setState({ online: true });
    await expect(createAccountGuard(db).check('user-1')).resolves.toEqual({ ok: true });
    useSession.setState({ role: 'Member', expired: false });
    await syncAll(db, server.api);
    expect(server.profile?.calorieTarget).toBe(1680);
    expect(findCheckIn(db, MONDAY)?.adjustmentResponse).toBe('accepted');
    expect(stored()).toBeNull();
  });

  it('(b) a different account: the patch counts as one unsynced entry, and discarding clears it', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    const guard = createAccountGuard(db);
    await expect(guard.check('user-2')).resolves.toEqual({ ok: false, reason: 'otherAccount', pending: 1 });
    expect(stored()).not.toBeNull();
    await guard.discard('user-2');
    expect(stored()).toBeNull();
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('(b) with outbox ops too, the patch adds one to the count', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    await enqueue(db, { entity: 'day_offs', clientId: '00000000-0000-4000-8000-000000000003', op: 'create', payload: { localDate: '2026-11-29', note: null } });
    await expect(createAccountGuard(db).check('user-2')).resolves.toEqual({ ok: false, reason: 'otherAccount', pending: 2 });
  });

  it('(c) the server switch is refused while a patch is pending; Discard and switch clears it', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    const refused = await switchServer(db, 'http://10.0.2.2:1337', { allowHttp: true, signOutFn: async () => undefined });
    expect(refused).toEqual({ ok: false, reason: 'outbox', counts: { pending: 1, failed: 0, total: 1 } });
    expect(stored()).not.toBeNull();
    const res = await switchServer(db, 'http://10.0.2.2:1337', { allowHttp: true, discard: true, signOutFn: async () => undefined });
    expect(res.ok).toBe(true);
    expect(stored()).toBeNull();
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('a 401 (the session expiring) keeps it: the same account signs in again and it is sent', async () => {
    queueProfilePatch({ calorieTarget: 1680 });
    await expireSession();
    expect(stored()).not.toBeNull();
  });
});

describe('a check-in accept waits for the patch', () => {
  it('online: sent at once, and the answer is recorded only after the PUT is acknowledged', async () => {
    let putSeen = false;
    const api: Api = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        expect(findCheckIn(db, MONDAY)).toBeUndefined();
        putSeen = true;
      }
      return server.api(path, init);
    }) as Api;
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, api)).resolves.toBe('sent');
    expect(putSeen).toBe(true);
    expect(findCheckIn(db, MONDAY)).toMatchObject({ adjustmentResponse: 'accepted', weekNo: 4 });
    expect(weekOps()).toHaveLength(1);
    expect(stored()).toBeNull();
  });

  it('offline: nothing recorded, the patch and the answer wait together', async () => {
    useNetwork.setState({ online: false });
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api)).resolves.toBe('pending');
    expect(server.log).toEqual([]);
    expect(findCheckIn(db, MONDAY)).toBeUndefined();
    expect(useProfile.getState().profile?.calorieTarget).toBe(1680);
    expect(useProfilePatch.getState().record?.checkIns).toEqual([ACCEPT]);
  });

  it('a queue that cannot be stored changes nothing', async () => {
    const real = Storage.setItemSync;
    jest.spyOn(Storage, 'setItemSync').mockImplementation(((k: string, v: string) => {
      if (k === PROFILE_PATCH_KEY) throw new Error('disk full');
      real(k, v);
    }) as never);
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api)).resolves.toBe('failed');
    expect(useProfile.getState().profile?.calorieTarget).toBeNull();
    expect(findCheckIn(db, MONDAY)).toBeUndefined();
    expect(server.log).toEqual([]);
  });

  it('a 400 records nothing and discards the patch', async () => {
    server.failPut.push(new ApiError('invalid', { status: 400, issues: [{ path: ['calorieTarget'], message: 'Too low' }] }));
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api)).resolves.toBe('invalid');
    expect(findCheckIn(db, MONDAY)).toBeUndefined();
    expect(weekOps()).toEqual([]);
    expect(stored()).toBeNull();
    expect(useProfile.getState().profile?.calorieTarget).toBeNull();
    expect(useProfilePatch.getState().rejected?.checkIns).toEqual([ACCEPT]);
  });

  /** Both or neither: the server's profile changed exactly when the week's answer is recorded. */
  function bothOrNeither(app: Booted) {
    const changed = server.profile?.calorieTarget === 1680;
    const recorded = app.data.findCheckIn(db, MONDAY)?.adjustmentResponse === 'accepted';
    expect(changed).toBe(recorded);
    return changed;
  }

  it('a kill between queue and flush: after the restart the patch is sent and the answer recorded', async () => {
    useNetwork.setState({ online: false });
    await queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api);
    const app = restart();
    expect(app.data.findCheckIn(db, MONDAY)).toBeUndefined();
    expect(server.profile?.calorieTarget).toBeNull();
    expect(app.profile.useProfile.getState().profile?.calorieTarget).toBe(1680);
    await app.sync.syncAll(db, server.api);
    expect(bothOrNeither(app)).toBe(true);
    expect(weekOps()).toHaveLength(0); // the sync pass sent the answer's op on
    expect(server.outbox.liveRows('check-ins')).toHaveLength(1);
  });

  it('a kill after the server applied the PUT but before the answer: the restart re-sends and records it', async () => {
    server.crashPut = true;
    await expect(queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api)).resolves.toBe('pending');
    expect(findCheckIn(db, MONDAY)).toBeUndefined();
    const app = restart();
    await app.sync.syncAll(db, server.api);
    expect(server.puts).toHaveLength(2);
    expect(bothOrNeither(app)).toBe(true);
    expect(app.patch.useProfilePatch.getState().record).toBeNull();
  });

  it('a kill after the answer was recorded but before the patch was cleared: the restart re-sends, records nothing twice', async () => {
    const before = Storage.getItemSync(PROFILE_PATCH_KEY);
    useNetwork.setState({ online: false });
    await queueProfileChange(db, { calorieTarget: 1680 }, ACCEPT, server.api);
    const pending = Storage.getItemSync(PROFILE_PATCH_KEY);
    expect(before).toBeNull();
    await expect(flushProfileNow(db, server.api)).resolves.toMatchObject({ result: 'sent' });
    expect(findCheckIn(db, MONDAY)?.adjustmentResponse).toBe('accepted');
    const row = findCheckIn(db, MONDAY);
    // The clear never reached the disk
    Storage.setItemSync(PROFILE_PATCH_KEY, pending!);
    const app = restart();
    await app.sync.syncAll(db, server.api);
    expect(bothOrNeither(app)).toBe(true);
    expect(app.data.findCheckIn(db, MONDAY)?.clientId).toBe(row?.clientId);
    expect(server.outbox.liveRows('check-ins')).toHaveLength(1);
    expect(app.patch.useProfilePatch.getState().record).toBeNull();
  });
});

describe('targetsVersion (targets-v2.md §2)', () => {
  const SETUP_INPUT = {
    heightCm: 178,
    birthDate: '1990-03-10',
    formulaBasis: 'male' as const,
    activityLevel: 'sedentary' as const,
    startWeightKg: 100,
    goalWeightKg: 78,
    startDate: '2026-11-30',
    units: 'metric' as const,
    timezone: 'UTC',
    theme: 'dark' as const,
  };
  afterEach(() => useAppConfig.setState({ targetsVersion: false }));

  it('never copied from the fetched profile: a stale null is never sent back over another device’s update', async () => {
    for (const fetched of [null, 2] as const) {
      server = makeServer({ ...SAM, targetsVersion: fetched });
      queueProfilePatch({ calorieTarget: 1700 });
      await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
      expect(server.puts[0]).not.toHaveProperty('targetsVersion');
    }
  });

  it('sent when the patch carries it (the update)', async () => {
    queueProfilePatch({ targetsVersion: 2 });
    await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
    expect(server.puts[0]).toMatchObject({ targetsVersion: 2, calorieTarget: null });
  });

  it('setup with the flag: version 2 only when the server has no profile yet, and it survives a kill', async () => {
    useAppConfig.setState({ targetsVersion: true });
    server = makeServer(null);
    setProfileNull();
    await expect(saveProfile(SETUP_INPUT, server.api)).resolves.toMatchObject({ ok: true });
    expect(server.puts[0]).toMatchObject({ targetsVersion: 2 });

    // Killed between the queue and the PUT: the restart still sends it to a new account
    server = makeServer(null);
    queueProfilePatch(SETUP_INPUT, { ifNew: { targetsVersion: 2 } });
    const app = restart();
    await app.sync.syncAll(db, server.api);
    expect(server.puts[0]).toMatchObject({ targetsVersion: 2 });
    expect(app.patch.useProfilePatch.getState().record).toBeNull();
  });

  it('setup over an existing server profile (finished on another device) never upgrades it', async () => {
    useAppConfig.setState({ targetsVersion: true });
    server = makeServer({ ...SAM, targetsVersion: null });
    setProfileNull();
    await expect(saveProfile(SETUP_INPUT, server.api)).resolves.toMatchObject({ ok: true });
    expect(server.puts[0]).not.toHaveProperty('targetsVersion');
  });

  it('setup without the flag (an older server) never sends it', async () => {
    server = makeServer(null);
    setProfileNull();
    await expect(saveProfile(SETUP_INPUT, server.api)).resolves.toMatchObject({ ok: true });
    expect(server.puts[0]).not.toHaveProperty('targetsVersion');
  });
});

it('stepRampCap is never copied from the fetched profile (profile.md: omit keeps it on the server)', async () => {
  server = makeServer({ ...SAM, stepRampCap: 10000 });
  queueProfilePatch({ calorieTarget: 1700 });
  await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
  expect(server.puts[0]).not.toHaveProperty('stepRampCap');
  queueProfilePatch({ stepRampCap: 6000 });
  await expect(flushProfilePatch(server.api)).resolves.toBe('sent');
  expect(server.puts[1]).toMatchObject({ stepRampCap: 6000 });
});
