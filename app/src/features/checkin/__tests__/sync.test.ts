/**
 * K3 (PR 15): the weekly check-ins as a synced per-user type (`check-ins`, S-CI2), the offline
 * data API that writes them, the one-per-weekOf clash merge, and the CheckInHistory adapter
 * over the table that K2's assembleInputs reads. Nothing here is user-visible yet (PR 16).
 *
 * Fixtures use the fictional sample user and the vectors' start date 2026-12-07 (a Monday).
 * Clocks are injected; the zone-sensitive cases pass their zone explicitly, so this suite
 * passes the same under TZ=UTC and Pacific/Auckland.
 */
import { eq, isNull, sql } from 'drizzle-orm';
import { CheckInInput, checkInDecision, dateOfTrackingDay, localDateOf, type IfThenEventRecord, type Profile } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue, ENTITY_TABLES, listOps, PUSH_ENTITIES } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { ENTITY_FIELDS, ENTITY_PATHS, flush, pull, PULL_ENTITIES, PULL_PAGE_SIZE, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { deviceTimeZone } from '@/setup/profile';
import { useSession } from '@/state/session';
import { checkInHistory, completeCheckIn, findCheckIn, saveCheckIn } from '../data';
import { assembleInputs, decisionInput, replayPlans } from '../inputs';
import { checkInCarryOver, ifThenEventKey } from '../merge';
import { checkIns } from '../schema';
import { isCheckInDue } from '../week';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const START = '2026-12-07';
const day = (n: number) => dateOfTrackingDay(START, n);
/** Week n's check-in Monday (tracking day 7n+1). */
const mondayOfWeek = (n: number) => day(7 * n + 1);
const W4 = mondayOfWeek(4); // 2027-01-04

const T0 = Date.parse('2027-01-04T09:00:00.000Z');
let clockMs = T0;
const UUID = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const SAMPLE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-12-07T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: START,
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
};

/** A check-in as another device (or an earlier install) would have POSTed it. */
const serverCheckIn = (n: number, over: Record<string, unknown> = {}) => ({
  clientId: UUID(n),
  weekOf: W4,
  weekNo: 4,
  stats: { avgKcal: 1810 },
  safety: [],
  suggestion: null,
  suggestionResponse: null,
  ifThenEvents: [],
  adjustmentOffered: null,
  adjustmentResponse: null,
  stepsChange: null,
  completedAt: null,
  ...over,
});
const ev = (e: IfThenEventRecord) => e;

let db: Db;
let server: FakeServer;

beforeEach(() => {
  clockMs = T0;
  setClock(() => clockMs);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});

afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

const ops = () => listOps(db);
const localRows = () => db.select().from(checkIns).all();
const liveRows = () => db.select().from(checkIns).where(isNull(checkIns.deletedAt)).all();
const writes = () => server.requests.filter((r) => r.method !== 'GET');
const tz = { timeZone: 'UTC' };

describe('check_ins sync wiring', () => {
  it('is a synced entity at check-ins, pushed and pulled (after the entities it reviews)', () => {
    expect(ENTITY_PATHS.check_ins).toBe('check-ins');
    expect(PUSH_ENTITIES).toContain('check_ins');
    expect(PULL_ENTITIES[PULL_ENTITIES.length - 1]).toBe('check_ins');
    expect(ENTITY_TABLES.check_ins).toBe(checkIns);
  });

  it('ENTITY_FIELDS.check_ins is exactly the CheckInInput keys plus the sync columns', () => {
    expect([...ENTITY_FIELDS.check_ins].sort()).toEqual([...Object.keys(CheckInInput.shape), 'documentId', 'updatedAt', 'deletedAt'].sort());
  });

  it('pull requests /api/check-ins with keyset params and fields[], never populate', async () => {
    server.seed('check-ins', serverCheckIn(1));
    await pull(db, server.api, 'check_ins');
    const [get] = server.requests.filter((r) => r.path === '/api/check-ins');
    expect(get.query).toEqual({
      'sort[0]': 'updatedAt:asc',
      'sort[1]': 'documentId:asc',
      'pagination[start]': '0',
      'pagination[limit]': String(PULL_PAGE_SIZE),
      'pagination[withCount]': 'false',
      ...Object.fromEntries(ENTITY_FIELDS.check_ins.map((f, i) => [`fields[${i}]`, f])),
    });
    expect(liveRows()).toEqual([expect.objectContaining({ clientId: UUID(1), weekOf: W4, weekNo: 4, stats: { avgKcal: 1810 } })]);
  });

  it('the shared CheckInInput is checked strictly before enqueue', async () => {
    const create = (payload: Record<string, unknown>) => enqueue(db, { entity: 'check_ins', clientId: UUID(2), op: 'create', payload });
    const { clientId: _c, ...body } = serverCheckIn(2);
    await expect(create({ ...body, mood: 'good' })).rejects.toMatchObject({ kind: 'invalid' });
    await expect(create({ ...body, weekOf: '2027-01-05' })).rejects.toMatchObject({ kind: 'invalid' });
    await expect(create({ ...body, adjustmentResponse: 'maybe' })).rejects.toMatchObject({ kind: 'invalid' });
    expect(localRows()).toEqual([]);
    await create(body);
    await expect(enqueue(db, { entity: 'check_ins', clientId: UUID(2), op: 'update', payload: { completedAt: 'Monday' } })).rejects.toMatchObject({
      kind: 'invalid',
    });
    await enqueue(db, { entity: 'check_ins', clientId: UUID(2), op: 'update', payload: { completedAt: '2027-01-04T10:00:00.000Z' } });
    expect(ops()).toHaveLength(1);
  });
});

describe('the data API (offline writes)', () => {
  const open = () =>
    saveCheckIn(db, { weekOf: W4, weekNo: 4, stats: { avgKcal: 1810 }, safety: [], adjustmentOffered: { key: 'offer.slow', kcal: -100 } });

  it('opening a check-in writes the row and its create op in one go', () => {
    const row = open();
    expect(row).toMatchObject({ weekOf: W4, weekNo: 4, completedAt: null, ifThenEvents: [], deletedAt: null, documentId: null });
    expect(findCheckIn(db, W4)?.clientId).toBe(row.clientId);
    expect(ops().map((o) => [o.entity, o.clientId, o.op])).toEqual([['check_ins', row.clientId, 'create']]);
  });

  it('completing a check-in offline writes the row and one op', async () => {
    server.offline = true;
    const opened = open();
    clockMs = Date.parse('2027-01-07T08:30:00.000Z');
    const done = completeCheckIn(db, {
      weekOf: W4,
      adjustmentResponse: 'accepted',
      ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' })],
    });
    expect(done.clientId).toBe(opened.clientId);
    expect(done).toMatchObject({ completedAt: '2027-01-07T08:30:00.000Z', adjustmentResponse: 'accepted' });
    expect(ops()).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ op: 'create', payload: expect.objectContaining({ completedAt: '2027-01-07T08:30:00.000Z', adjustmentResponse: 'accepted' }) });
    expect((await flush(db, server.api)).stoppedBy).toBe('offline');

    server.offline = false;
    server.clearRequests();
    clockMs += 3_600_000;
    await syncAll(db, server.api);
    expect(writes().map((r) => r.method)).toEqual(['POST']);
    expect(server.liveRows('check-ins')).toEqual([
      expect.objectContaining({ clientId: opened.clientId, weekOf: W4, completedAt: '2027-01-07T08:30:00.000Z', adjustmentResponse: 'accepted' }),
    ]);
    expect(ops()).toEqual([]);
  });

  it('answering a synced check-in is one update with only what changed, never clientId', async () => {
    open();
    await syncAll(db, server.api);
    server.clearRequests();
    completeCheckIn(db, { weekOf: W4, adjustmentResponse: 'declined' });
    expect(ops().map((o) => [o.op, o.payload])).toEqual([['update', { adjustmentResponse: 'declined', completedAt: new Date(T0).toISOString() }]]);
    await syncAll(db, server.api);
    expect(writes().map((r) => [r.method, r.body?.data])).toEqual([['PUT', { adjustmentResponse: 'declined', completedAt: new Date(T0).toISOString() }]]);
  });

  it('completing again keeps the first completedAt', () => {
    open();
    completeCheckIn(db, { weekOf: W4 });
    clockMs += 86_400_000;
    expect(completeCheckIn(db, { weekOf: W4, suggestionResponse: 'tryIt' }).completedAt).toBe(new Date(T0).toISOString());
  });

  it('an undone fast +200 is stored as adjustmentResponse null', async () => {
    open();
    completeCheckIn(db, { weekOf: W4, adjustmentResponse: 'accepted' });
    await syncAll(db, server.api);
    saveCheckIn(db, { weekOf: W4, adjustmentResponse: null });
    expect(ops().map((o) => o.payload)).toEqual([{ adjustmentResponse: null }]);
    expect(findCheckIn(db, W4)?.adjustmentResponse).toBeNull();
  });

  it('an invalid write throws and writes nothing', () => {
    expect(() => saveCheckIn(db, { weekOf: '2027-01-05', weekNo: 4 })).toThrow(ApiError);
    expect(() => saveCheckIn(db, { weekOf: W4 })).toThrow(ApiError); // a new check-in needs its weekNo
    open();
    expect(() => saveCheckIn(db, { weekOf: W4, suggestionResponse: 'x'.repeat(40) })).toThrow(ApiError);
    expect(localRows()).toHaveLength(1);
    expect(ops()).toHaveLength(1);
  });

  it('the row and its op are one transaction', () => {
    db.run(sql`create trigger no_outbox before insert on outbox begin select raise(abort, 'outbox down'); end`);
    expect(() => open()).toThrow();
    expect(localRows()).toEqual([]);
  });
});

describe('the clash rule (one check-in per weekOf)', () => {
  it('a never-sent local check-in: the server row is kept and the local answers carry over as one update', async () => {
    const srv = server.seed('check-ins', serverCheckIn(9, { ifThenEvents: [ev({ week: 4, type: 'checkIn' })] }));
    saveCheckIn(db, { weekOf: W4, weekNo: 4, stats: { avgKcal: 1795 }, adjustmentOffered: { key: 'offer.slow' } });
    completeCheckIn(db, {
      weekOf: W4,
      adjustmentResponse: 'accepted',
      stepsChange: { action: 'raise', from: 6000, to: 7000, undone: false },
      ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' })],
    });

    await pull(db, server.api, 'check_ins');

    expect(liveRows().map((r) => [r.clientId, r.documentId])).toEqual([[UUID(9), srv.documentId]]);
    expect(localRows()).toHaveLength(1); // never sent: the rival is dropped outright
    const merged = {
      adjustmentResponse: 'accepted',
      adjustmentOffered: { key: 'offer.slow' },
      stepsChange: { action: 'raise', from: 6000, to: 7000, undone: false },
      completedAt: new Date(T0).toISOString(),
      ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' })],
    };
    expect(ops().map((o) => [o.clientId, o.op, o.payload])).toEqual([[UUID(9), 'update', merged]]);
    expect(findCheckIn(db, W4)).toMatchObject({ clientId: UUID(9), ...merged, stats: { avgKcal: 1810 } });

    await syncAll(db, server.api);
    expect(writes().map((r) => [r.method, r.path])).toEqual([['PUT', `/api/check-ins/${srv.documentId}`]]);
    expect(server.liveRows('check-ins')).toEqual([expect.objectContaining({ clientId: UUID(9), ...merged })]);
  });

  it("the server's own answers are kept; a decisive local answer replaces its Later", () => {
    const srv = {
      ...serverCheckIn(9),
      suggestionResponse: 'skip',
      adjustmentResponse: 'later',
      stepsChange: { action: 'raise', from: 6000, to: 7000, undone: false },
      completedAt: '2027-01-04T20:00:00.000Z',
    };
    const rival = {
      ...serverCheckIn(1),
      suggestionResponse: 'tryIt',
      adjustmentResponse: 'declined',
      stepsChange: { action: 'raise', from: 6000, to: 7000, undone: true },
      completedAt: '2027-01-05T07:00:00.000Z',
    };
    expect(checkInCarryOver(rival, srv)).toEqual({ adjustmentResponse: 'declined' });
    // Later never replaces anything, and nothing new means nothing to carry
    expect(checkInCarryOver({ ...rival, adjustmentResponse: 'later' }, { ...srv, adjustmentResponse: 'accepted' })).toBeNull();
    expect(checkInCarryOver(serverCheckIn(1), serverCheckIn(9))).toBeNull();
  });

  it('only if-then events missing from the server row carry over, matched by their stable key', () => {
    const srvEvents = [
      ev({ week: 4, type: 'checkIn' }),
      ev({ week: 4, type: 'stuckYes', id: 1 }),
      ev({ week: 4, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }),
    ];
    const localEvents = [
      ev({ week: 4, type: 'checkIn', safetyMessage: false }), // the same week's checkIn
      ev({ week: 4, type: 'stuckNo', id: 1 }), // a second answer for plan 1 this week: the server's stands
      ev({ week: 4, type: 'tryIt', area: 'protein', kind: 'plan', cue: 'after lunch', action: 'add eggs' }), // same plan, other words
      ev({ week: 4, type: 'tryIt', area: 'logging', cue: 'I sit down to eat', action: "type what's on the plate" }),
      ev({ week: 4, type: 'remove', id: 2 }),
      ev({ week: 4, type: 'remove', id: 2 }), // a local duplicate goes once
    ];
    expect(checkInCarryOver({ ...serverCheckIn(1), ifThenEvents: localEvents }, { ...serverCheckIn(9), ifThenEvents: srvEvents })).toEqual({
      ifThenEvents: [...srvEvents, localEvents[3], localEvents[4]],
    });
    expect(ifThenEventKey(ev({ week: 4, type: 'tryIt', area: 'steps' }))).toBe(ifThenEventKey(ev({ week: 4, type: 'tryIt', area: 'steps', kind: 'plan' })));
    expect(ifThenEventKey(ev({ week: 4, type: 'tryIt', area: 'steps' }))).not.toBe(ifThenEventKey(ev({ week: 4, type: 'tryIt', area: 'steps', kind: 'barrier' })));
    expect(ifThenEventKey(ev({ week: 4, type: 'stuckYes', id: 3 }))).toBe(ifThenEventKey(ev({ week: 4, type: 'stuckNo', id: 3 })));
    expect(ifThenEventKey(ev({ week: 5, type: 'stuckYes', id: 3 }))).not.toBe(ifThenEventKey(ev({ week: 4, type: 'stuckYes', id: 3 })));
  });

  it('an answer that replaces Later brings the earlier completedAt, so the change dates from its own answer', () => {
    const srv = { ...serverCheckIn(9), adjustmentOffered: { key: 'offer.slow' }, adjustmentResponse: 'later', completedAt: '2027-01-08T19:00:00.000Z' };
    const rival = { ...serverCheckIn(1), adjustmentOffered: { key: 'offer.slow' }, adjustmentResponse: 'accepted', completedAt: '2027-01-05T07:00:00.000Z' };
    expect(checkInCarryOver(rival, srv)).toEqual({ adjustmentResponse: 'accepted', completedAt: '2027-01-05T07:00:00.000Z' });
    // the server's completion was earlier: it stands
    expect(checkInCarryOver({ ...rival, completedAt: '2027-01-09T07:00:00.000Z' }, srv)).toEqual({ adjustmentResponse: 'accepted' });
    // no Later replaced: completedAt keeps the server's value
    expect(checkInCarryOver({ ...rival, adjustmentResponse: null, suggestionResponse: 'tryIt' }, srv)).toEqual({ suggestionResponse: 'tryIt' });
    // the server never completed: the rival's completion fills it
    expect(checkInCarryOver(rival, { ...srv, completedAt: null })).toEqual({ adjustmentResponse: 'accepted', completedAt: '2027-01-05T07:00:00.000Z' });
  });

  it('end to end: the merged row dates the accepted change from the earlier completion', async () => {
    server.seed('check-ins', serverCheckIn(9, { adjustmentOffered: { key: 'offer.slow' }, adjustmentResponse: 'later', completedAt: '2027-01-08T19:00:00.000Z' }));
    clockMs = Date.parse('2027-01-07T08:00:00.000Z'); // Thursday, day 32
    saveCheckIn(db, { weekOf: W4, weekNo: 4, adjustmentOffered: { key: 'offer.slow' } });
    completeCheckIn(db, { weekOf: W4, adjustmentResponse: 'accepted' });
    await pull(db, server.api, 'check_ins');
    const [past] = checkInHistory(db, tz).before(mondayOfWeek(8));
    expect(past).toMatchObject({ adjustmentResponse: 'accepted', completedOn: day(32) });
  });

  it("stats and safety carry over only onto the server's empty values", () => {
    const rival = { ...serverCheckIn(1), stats: { avgKcal: 1795 }, safety: ['safety.fast'] };
    expect(checkInCarryOver(rival, { ...serverCheckIn(9), stats: {}, safety: [] })).toEqual({ stats: { avgKcal: 1795 }, safety: ['safety.fast'] });
    expect(checkInCarryOver(rival, { ...serverCheckIn(9), stats: null, safety: null })).toEqual({ stats: { avgKcal: 1795 }, safety: ['safety.fast'] });
    expect(checkInCarryOver(rival, { ...serverCheckIn(9), stats: { avgKcal: 1810 }, safety: ['safety.lowWeek'] })).toBeNull();
    // an empty rival never empties the server's
    expect(checkInCarryOver({ ...rival, stats: {}, safety: [] }, { ...serverCheckIn(9), stats: {}, safety: [] })).toBeNull();
  });

  it('a server row answered and then undone (offer and completedAt, response null) is not refilled', () => {
    const undone = { ...serverCheckIn(9), adjustmentOffered: { key: 'safety.fast' }, adjustmentResponse: null, completedAt: '2027-01-05T07:00:00.000Z' };
    const rival = { ...serverCheckIn(1), adjustmentOffered: { key: 'safety.fast' }, adjustmentResponse: 'accepted', completedAt: '2027-01-05T06:00:00.000Z' };
    expect(checkInCarryOver(rival, undone)).toBeNull();
    // unanswered (not completed) or no offer: a null is a gap, and the rival fills it
    expect(checkInCarryOver(rival, { ...undone, completedAt: null })).toEqual({ adjustmentResponse: 'accepted', completedAt: '2027-01-05T06:00:00.000Z' });
    expect(checkInCarryOver(rival, { ...undone, adjustmentOffered: null })).toEqual({ adjustmentResponse: 'accepted', adjustmentOffered: { key: 'safety.fast' } });
  });

  it('the merged event list never passes the 50-event cap', () => {
    const srvEvents = Array.from({ length: 49 }, (_, i) => ev({ week: 4, type: 'remove', id: i + 1 }));
    const localEvents = [ev({ week: 4, type: 'remove', id: 100 }), ev({ week: 4, type: 'remove', id: 101 })];
    const carry = checkInCarryOver({ ...serverCheckIn(1), ifThenEvents: localEvents }, { ...serverCheckIn(9), ifThenEvents: srvEvents });
    expect(carry?.ifThenEvents).toHaveLength(50);
  });

  it('both rows on the server: one live row per weekOf, the rival tombstoned there, and a second sync changes nothing', async () => {
    const srv = server.seed('check-ins', serverCheckIn(9));
    // This device completes week 4 offline, then syncs: its POST lands next to the other row.
    saveCheckIn(db, { weekOf: W4, weekNo: 4, stats: { avgKcal: 1795 } });
    completeCheckIn(db, { weekOf: W4, adjustmentResponse: 'accepted', ifThenEvents: [ev({ week: 4, type: 'checkIn' })] });
    const mine = findCheckIn(db, W4)!.clientId;

    await syncAll(db, server.api);
    await syncAll(db, server.api);
    expect(server.liveRows('check-ins').map((r) => [r.clientId, r.adjustmentResponse, r.completedAt, r.ifThenEvents])).toEqual([
      [UUID(9), 'accepted', new Date(T0).toISOString(), [ev({ week: 4, type: 'checkIn' })]],
    ]);
    expect(server.rows('check-ins').find((r) => r.clientId === mine)?.deletedAt).toEqual(expect.any(String));
    expect(liveRows().map((r) => [r.clientId, r.documentId])).toEqual([[UUID(9), srv.documentId]]);
    expect(ops()).toEqual([]);
    const putsToKept = server.requests.filter((r) => r.method === 'PUT' && r.path === `/api/check-ins/${srv.documentId}`);
    expect(putsToKept).toHaveLength(1);

    // idempotent: more syncs write nothing and keep one live row
    server.clearRequests();
    await syncAll(db, server.api);
    await syncAll(db, server.api);
    expect(writes()).toEqual([]);
    expect(liveRows()).toHaveLength(1);
    expect(ops()).toEqual([]);
  });

  it('a rival with nothing new is removed and nothing is carried over', async () => {
    server.seed('check-ins', serverCheckIn(9, { adjustmentResponse: 'accepted' }));
    saveCheckIn(db, { weekOf: W4, weekNo: 4, stats: { avgKcal: 1795 } });
    await pull(db, server.api, 'check_ins');
    expect(liveRows().map((r) => r.clientId)).toEqual([UUID(9)]);
    expect(ops()).toEqual([]);
  });

  it('a tombstoned server row clashes with nothing', async () => {
    server.seed('check-ins', serverCheckIn(9, { deletedAt: '2027-01-04T08:00:00.000Z' }));
    const mine = saveCheckIn(db, { weekOf: W4, weekNo: 4 });
    await pull(db, server.api, 'check_ins');
    expect(liveRows().map((r) => r.clientId)).toEqual([mine.clientId]);
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[mine.clientId, 'create']]);
  });

  it('after a merge the data API finds the kept row by its weekOf', async () => {
    server.seed('check-ins', serverCheckIn(9));
    saveCheckIn(db, { weekOf: W4, weekNo: 4 });
    await pull(db, server.api, 'check_ins');
    const row = completeCheckIn(db, { weekOf: W4, adjustmentResponse: 'declined' });
    expect(row.clientId).toBe(UUID(9));
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[UUID(9), 'update']]);
  });
});

describe('the CheckInHistory adapter over check_ins', () => {
  const seedRow = (n: number, weekNo: number, over: Partial<typeof checkIns.$inferInsert> = {}) =>
    db
      .insert(checkIns)
      .values({ clientId: UUID(n), updatedAt: '2027-01-01T00:00:00.000Z', weekOf: mondayOfWeek(weekNo), weekNo, ...over })
      .run();

  it('before(weekOf) is every earlier live check-in, oldest first, as PastCheckIn', () => {
    seedRow(3, 3, { completedAt: '2026-12-28T10:00:00.000Z', adjustmentResponse: 'declined', ifThenEvents: [ev({ week: 3, type: 'checkIn' })] });
    seedRow(1, 1, { stepsChange: { action: 'baseline', from: 0, to: 6000, undone: false } });
    seedRow(2, 2, { completedAt: '2026-12-21T10:00:00.000Z', deletedAt: '2026-12-22T00:00:00.000Z' });
    seedRow(5, 5, { completedAt: '2027-01-11T10:00:00.000Z' });
    const h = checkInHistory(db, tz);
    expect(h.before(mondayOfWeek(5))).toEqual([
      { weekOf: mondayOfWeek(1), weekNo: 1, completedOn: null, adjustmentResponse: null, stepsChange: { action: 'baseline', from: 0, to: 6000, undone: false }, ifThenEvents: [] },
      { weekOf: mondayOfWeek(3), weekNo: 3, completedOn: '2026-12-28', adjustmentResponse: 'declined', stepsChange: null, ifThenEvents: [ev({ week: 3, type: 'checkIn' })] },
    ]);
    expect(h.before(mondayOfWeek(1))).toEqual([]);
  });

  it('completedAt becomes a device-local date in the given zone', () => {
    seedRow(1, 1, { completedAt: '2026-12-14T20:00:00.000Z' });
    expect(checkInHistory(db, { timeZone: 'UTC' }).before(mondayOfWeek(2))[0].completedOn).toBe('2026-12-14');
    expect(checkInHistory(db, { timeZone: 'Pacific/Auckland' }).before(mondayOfWeek(2))[0].completedOn).toBe('2026-12-15');
    expect(checkInHistory(db, { timeZone: 'America/Los_Angeles' }).before(mondayOfWeek(2))[0].completedOn).toBe('2026-12-14');
    // without a zone: the device's
    expect(checkInHistory(db).before(mondayOfWeek(2))[0].completedOn).toBe(localDateOf(new Date('2026-12-14T20:00:00.000Z'), deviceTimeZone()));
  });

  it('lastCompletedWeekOf is the latest completed live weekOf, else null', () => {
    const h = checkInHistory(db, tz);
    expect(h.lastCompletedWeekOf()).toBeNull();
    seedRow(1, 1, { completedAt: '2026-12-14T10:00:00.000Z' });
    seedRow(2, 2); // opened, not completed
    seedRow(3, 3, { completedAt: '2026-12-28T10:00:00.000Z', deletedAt: '2026-12-29T00:00:00.000Z' });
    expect(h.lastCompletedWeekOf()).toBe(mondayOfWeek(1));
    expect(isCheckInDue({ today: day(17), startDate: START, lastCompletedWeekOf: h.lastCompletedWeekOf() })).toMatchObject({ due: true, weekNo: 2 });
  });

  it('a pulled row with null JSON reads as no events and no steps change', async () => {
    server.seed('check-ins', serverCheckIn(9, { ifThenEvents: null, stats: null, safety: null }));
    await pull(db, server.api, 'check_ins');
    expect(checkInHistory(db, tz).before(mondayOfWeek(5))).toEqual([
      { weekOf: W4, weekNo: 4, completedOn: null, adjustmentResponse: null, stepsChange: null, ifThenEvents: [] },
    ]);
  });

  it('end to end: check-ins written through the data API feed assembleInputs', () => {
    // week 4: the slow-loss offer accepted on Thursday morning in Auckland (still Wednesday in UTC)
    clockMs = Date.parse('2027-01-06T20:00:00.000Z');
    saveCheckIn(db, { weekOf: mondayOfWeek(4), weekNo: 4, adjustmentOffered: { key: 'offer.slow' } });
    completeCheckIn(db, {
      weekOf: mondayOfWeek(4),
      adjustmentResponse: 'accepted',
      ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' })],
    });
    // week 5: the fast +200 accepted, then undone (stored as null), and plan 1 stuck
    clockMs = Date.parse('2027-01-11T09:00:00.000Z');
    completeCheckIn(db, {
      weekOf: mondayOfWeek(5),
      weekNo: 5,
      adjustmentResponse: 'accepted',
      ifThenEvents: [ev({ week: 5, type: 'checkIn' }), ev({ week: 5, type: 'stuckYes', id: 1 })],
    });
    saveCheckIn(db, { weekOf: mondayOfWeek(5), adjustmentResponse: null });
    // week 6: opened, declined, not completed
    saveCheckIn(db, { weekOf: mondayOfWeek(6), weekNo: 6, adjustmentResponse: 'declined' });

    const assemble = (timeZone: string) =>
      assembleInputs(db, {
        today: day(57),
        profile: SAMPLE,
        targets: { calories: 1550, proteinG: 125, tdee: 2046.9 },
        medicationMode: false,
        planActive: false,
        history: checkInHistory(db, { timeZone }),
        steps: null,
      });
    const nz = assemble('Pacific/Auckland');
    expect(nz.decision).toMatchObject({ asOfDay: 57, lastTargetChangeDay: 32, lastDeclineDay: 43 });
    expect(assemble('UTC').decision.lastTargetChangeDay).toBe(31);
    expect(nz.ifThen.plans).toEqual([
      { id: 1, area: 'protein', kind: 'plan', status: 'active', createdWeek: 4, stuckWeek: 5, cue: 'my gym session', action: 'have a shake' },
    ]);
    expect(nz.ifThen.area.activeAreas).toEqual(['protein']);
    expect(() => checkInDecision(decisionInput(nz))).not.toThrow();
    expect(checkInHistory(db, tz).lastCompletedWeekOf()).toBe(mondayOfWeek(5));
  });
});

describe('the account wipe', () => {
  it('a server switch empties check_ins and their ops', () => {
    saveCheckIn(db, { weekOf: W4, weekNo: 4 });
    wipeLocal(db);
    expect(localRows()).toEqual([]);
    expect(db.select().from(outbox).where(eq(outbox.entity, 'check_ins')).all()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// #83 and #85 for check-ins: the lower documentId wins on every device; a 409 already_exists
// adopts the server row. Answers merge with checkInCarryOver either way.

describe('check-ins: crossed merges and 409 already_exists', () => {
  const live = (d: Db) => d.select().from(checkIns).where(isNull(checkIns.deletedAt)).all();

  it('two devices, both synced, pulling each other\'s week in crossed order: one live row everywhere, answers merged', async () => {
    const dbB = createDb('memory');
    saveCheckIn(db, { weekOf: W4, weekNo: 4, stats: { avgKcal: 1810 }, adjustmentOffered: { key: 'offer.slow', kcal: -100 }, adjustmentResponse: 'accepted' });
    await flush(db, server.api);
    saveCheckIn(dbB, { weekOf: W4, weekNo: 4, stats: { avgKcal: 1810 }, ifThenEvents: [{ week: 4, type: 'checkIn' }] });
    await flush(dbB, server.api);
    const rows = server.rows('check-ins');
    expect(rows).toHaveLength(2);
    const winnerDoc = [...rows].sort((a, b) => (a.documentId < b.documentId ? -1 : 1))[0].documentId;
    // Crossed: each device pulls the other's row before either flushes its merge.
    await pull(db, server.api, 'check_ins');
    await pull(dbB, server.api, 'check_ins');
    for (let i = 0; i < 2; i++) {
      await syncAll(db, server.api);
      await syncAll(dbB, server.api);
    }
    const kept = server.liveRows('check-ins');
    expect(kept.map((r) => r.documentId)).toEqual([winnerDoc]);
    // Both devices' answers are on the kept row.
    expect(kept[0]).toMatchObject({ adjustmentResponse: 'accepted', ifThenEvents: [expect.objectContaining({ type: 'checkIn', week: 4 })] });
    for (const d of [db, dbB]) {
      expect(live(d).map((r) => r.documentId)).toEqual([winnerDoc]);
      // The answers and if-then events survive on both devices, not just on the server.
      expect(live(d)[0]).toMatchObject({ adjustmentResponse: 'accepted', ifThenEvents: [expect.objectContaining({ type: 'checkIn', week: 4 })] });
      expect(d.select().from(outbox).all()).toHaveLength(0);
    }
  });

  /** Week 3 added a protein plan (id 1), synced from elsewhere: no op on this device. */
  const plannedAtWeek3 = async (d: Db) => {
    completeCheckIn(d, {
      weekOf: mondayOfWeek(3),
      weekNo: 3,
      ifThenEvents: [ev({ week: 3, type: 'checkIn' }), ev({ week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' })],
    });
    await flush(d, server.api);
  };
  const plansOn = (d: Db) => replayPlans(checkInHistory(d, tz).before(mondayOfWeek(6)));

  it('a removed plan stays removed after a sync round trip: another device pulls the remove and never asks about it', async () => {
    await plannedAtWeek3(db);
    saveCheckIn(db, { weekOf: W4, weekNo: 4, ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'remove', id: 1 })] });
    await flush(db, server.api);
    expect(server.liveRows('check-ins').find((r) => r.weekOf === W4)?.ifThenEvents).toEqual([
      { week: 4, type: 'checkIn' },
      { week: 4, type: 'remove', id: 1 },
    ]);
    const dbB = createDb('memory');
    await pull(dbB, server.api, 'check_ins');
    expect(plansOn(dbB)).toEqual([expect.objectContaining({ id: 1, status: 'removed' })]);
    // Week 5 on the other device: no stick question
    const inputs = assembleInputs(dbB, {
      today: day(36),
      profile: SAMPLE,
      targets: { calories: 1550, proteinG: 125, tdee: 2046.9 },
      medicationMode: false,
      planActive: false,
      history: checkInHistory(dbB, tz),
      steps: null,
    });
    expect(inputs.ifThen.plans).toEqual([expect.objectContaining({ id: 1, status: 'removed' })]);
    expect(inputs.ifThen.area.activeAreas).toEqual([]);
  });

  it('a removal survives a crossed merge with a Yes from another device: removed on both, every order', async () => {
    const dbB = createDb('memory');
    await plannedAtWeek3(db);
    await pull(dbB, server.api, 'check_ins');
    saveCheckIn(db, { weekOf: W4, weekNo: 4, ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'remove', id: 1 })] });
    await flush(db, server.api);
    saveCheckIn(dbB, { weekOf: W4, weekNo: 4, ifThenEvents: [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'stuckYes', id: 1 })] });
    await flush(dbB, server.api);
    expect(server.rows('check-ins').filter((r) => r.weekOf === W4)).toHaveLength(2);
    await pull(db, server.api, 'check_ins');
    await pull(dbB, server.api, 'check_ins');
    for (let i = 0; i < 2; i++) {
      await syncAll(db, server.api);
      await syncAll(dbB, server.api);
    }
    const kept = server.liveRows('check-ins').filter((r) => r.weekOf === W4);
    expect(kept).toHaveLength(1);
    expect((kept[0].ifThenEvents as IfThenEventRecord[]).map(ifThenEventKey).sort()).toEqual(['checkIn:4', 'remove:4:1', 'stick:4:1']);
    for (const d of [db, dbB]) {
      expect(plansOn(d)).toEqual([expect.objectContaining({ id: 1, status: 'removed' })]);
      expect(d.select().from(outbox).all()).toHaveLength(0);
    }
  });

  it('a crossed merge renumbers this week\'s plans: a remove that names another area is skipped, so the other device\'s plan survives', () => {
    // Plan 1 from week 3. Week 4: A tries protein (plan 2 on A) and removes it; B tries logging.
    const week3 = { weekOf: mondayOfWeek(3), weekNo: 3, completedOn: '2027-01-04', adjustmentResponse: null, stepsChange: null,
      ifThenEvents: [ev({ week: 3, type: 'checkIn' }), ev({ week: 3, type: 'tryIt', area: 'steps', cue: 'lunch', action: 'walk for 10 minutes' })] };
    const onA = [
      ev({ week: 4, type: 'checkIn' }),
      ev({ week: 4, type: 'tryIt', area: 'protein', kind: 'plan', cue: 'my gym session', action: 'have a shake' }),
      ev({ week: 4, type: 'remove', id: 2, area: 'protein', kind: 'plan' }),
    ];
    const onB = [ev({ week: 4, type: 'checkIn' }), ev({ week: 4, type: 'tryIt', area: 'logging', kind: 'plan', cue: 'I sit down to eat', action: "type what's on the plate" })];
    // On A alone, the remove takes its own plan
    expect(replayPlans([week3, { ...week3, weekNo: 4, ifThenEvents: onA }]).find((p) => p.area === 'protein')?.status).toBe('removed');
    // B's row kept, A's events appended: logging is plan 2 now, protein plan 3
    const merged = checkInCarryOver({ ifThenEvents: onA }, { ifThenEvents: onB })?.ifThenEvents as IfThenEventRecord[];
    expect(merged.map(ifThenEventKey)).toEqual(['checkIn:4', 'tryIt:4:logging:plan', 'tryIt:4:protein:plan', 'remove:4:2']);
    const plans = replayPlans([week3, { ...week3, weekNo: 4, ifThenEvents: merged }]);
    expect(plans.find((p) => p.area === 'logging')).toMatchObject({ id: 2, status: 'pending' });
    expect(plans.find((p) => p.id === 1)).toMatchObject({ area: 'steps', status: 'pending' });
  });

  it('a remove without area or kind (as stored before them) still removes its plan', () => {
    const week3 = { weekOf: mondayOfWeek(3), weekNo: 3, completedOn: null, adjustmentResponse: null, stepsChange: null,
      ifThenEvents: [ev({ week: 3, type: 'checkIn' }), ev({ week: 3, type: 'tryIt', area: 'steps' }), ev({ week: 3, type: 'remove', id: 1 })] };
    expect(replayPlans([week3])).toEqual([expect.objectContaining({ id: 1, status: 'removed' })]);
  });

  it('a remove with area and kind passes the strict CheckInInput, and both survive the server\'s parse', async () => {
    const e = ev({ week: 4, type: 'remove', id: 2, area: 'protein', kind: 'plan' });
    saveCheckIn(db, { weekOf: W4, weekNo: 4, ifThenEvents: [ev({ week: 4, type: 'checkIn' }), e] });
    await flush(db, server.api);
    expect(server.liveRows('check-ins')[0].ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }, e]);
    expect(CheckInInput.parse({ ...serverCheckIn(3), ifThenEvents: [e] }).ifThenEvents).toEqual([e]);
  });

  it('a create refused with 409 already_exists adopts the server\'s week with our answers merged, nothing failed', async () => {
    server.enforceNaturalKeys = true;
    const srv = server.seed('check-ins', serverCheckIn(9));
    saveCheckIn(db, { weekOf: W4, weekNo: 4, adjustmentOffered: { key: 'offer.slow', kcal: -100 }, adjustmentResponse: 'declined' });
    await flush(db, server.api);
    expect(listOps(db).filter((o) => o.status === 'failed')).toHaveLength(0);
    expect(live(db).map((r) => [r.clientId, r.documentId, r.adjustmentResponse])).toEqual([[UUID(9), srv.documentId, 'declined']]);
    expect(server.liveRows('check-ins')).toEqual([expect.objectContaining({ documentId: srv.documentId, adjustmentResponse: 'declined' })]);
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });
});
