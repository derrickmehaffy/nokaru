/**
 * Stale saves (docs/contracts/gym.md `setsRev`, "Stale saves"; QA 2 on #842): a session's sets
 * revision moves on every write that changes `sets` and never on a heart-rate patch; a PUT with
 * `ifSetsRev` that no longer matches writes nothing (409 stale_sets); without it the last write wins.
 */
import { randomUUID } from 'node:crypto';

import { TYPES } from '../helpers/fixtures';
import { inProcessLocks } from '../helpers/locks';
import { callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = session.path;
const UID = 'api::workout-session.workout-session';

let A: McpUser;

beforeAll(async () => {
  await setupStrapi();
  A = await seedUser('Rita Revision');
});
afterAll(async () => {
  await teardownStrapi();
});

const set = (setIndex: number, weight: number, over: Record<string, unknown> = {}) => ({ exerciseId: 'leg-press', swapId: null, setIndex, warmup: false, weight, unit: 'kg', reps: 10, done: true, doneAt: null, hr: null, ...over });
const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const create = (u: McpUser = A) =>
  request()
    .post(PATH)
    .set(as(u.token))
    .send({ data: { ...session.input(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sets: [set(0, 50), set(1, 50)] } });
const put = (id: string, data: Record<string, unknown>, u: McpUser = A) => request().put(`${PATH}/${id}`).set(as(u.token)).send({ data });
const stored = async (documentId: string) => (await getStrapi().db.query(UID).findOne({ where: { documentId } })) as { setsRev: number; sets: Array<Record<string, unknown>>; notes: string | null };

describe('setsRev moves with the sets only', () => {
  it('0 at create; +1 on a PUT with sets; not on notes, a heart-rate patch, or a client-sent setsRev', async () => {
    const s = (await create()).body.data;
    expect(s.setsRev).toBe(0);
    const res = await put(s.documentId, { sets: [set(0, 52), set(1, 52)] });
    expect(res.status).toBe(200);
    expect(res.body.data.setsRev).toBe(1);
    expect((await put(s.documentId, { notes: 'Easy', setsRev: 99 })).body.data.setsRev).toBe(1);
    const patch = await put(s.documentId, { setHeartRates: [{ exerciseId: 'leg-press', setIndex: 0, hr: { avg: 100, max: 120, recoveryDrop: 10 } }] });
    expect(patch.status).toBe(200);
    expect(await stored(s.documentId)).toMatchObject({ setsRev: 1, notes: 'Easy' });
    expect((await stored(s.documentId)).sets[0].hr).toEqual({ avg: 100, max: 120, recoveryDrop: 10 });
  });
});

describe('ifSetsRev', () => {
  it('matching: written and moved; stale: 409 stale_sets with the current revision, nothing written', async () => {
    const s = (await create()).body.data;
    expect((await put(s.documentId, { sets: [set(0, 55)], ifSetsRev: 0 })).status).toBe(200);
    const stale = await put(s.documentId, { sets: [set(0, 99)], ifSetsRev: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details).toEqual({ code: 'stale_sets', field: 'sets', setsRev: 1 });
    expect(JSON.stringify(stale.body)).not.toContain('55');
    expect((await stored(s.documentId)).sets.map((x) => x.weight)).toEqual([55]);
  });

  it('a heart-rate patch never makes a later save stale', async () => {
    const s = (await create()).body.data;
    await put(s.documentId, { setHeartRates: [{ exerciseId: 'leg-press', setIndex: 1, hr: { avg: 99, max: 110, recoveryDrop: 8 } }] });
    expect((await put(s.documentId, { sets: [set(0, 51), set(1, 51)], ifSetsRev: 0 })).status).toBe(200);
  });

  it('left out, the last write wins as before; sent without sets, ignored', async () => {
    const s = (await create()).body.data;
    await put(s.documentId, { sets: [set(0, 53)] });
    expect((await put(s.documentId, { sets: [set(0, 54)] })).status).toBe(200);
    expect((await put(s.documentId, { notes: 'Fine', ifSetsRev: 0 })).status).toBe(200);
    expect(await stored(s.documentId)).toMatchObject({ setsRev: 2, notes: 'Fine' });
  });

  it('another user’s session is 404, never a stale answer that would show its revision', async () => {
    const s = (await create()).body.data;
    const B = await seedUser('Ben Borrower');
    const res = await put(s.documentId, { sets: [set(0, 1)], ifSetsRev: 7 }, B);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('setsRev');
  });

  it('a past-set edit by Claude moves it, so the phone’s stale save is refused, not silently applied (QA 2 on #842)', async () => {
    const s = (await create()).body.data;
    const raw = (await issueGrant(A, { gym: 'write' })).raw;
    okOf(await callTool(raw, 'update_past_set', { clientId: randomUUID(), sessionId: s.documentId, exercise: 'leg-press', set: 1, reps: 12 }));
    expect((await stored(s.documentId)).setsRev).toBe(1);
    // The phone's Edit sets was opened on revision 0
    const stale = await put(s.documentId, { sets: [set(0, 50), set(1, 60)], ifSetsRev: 0 });
    expect(stale.status).toBe(409);
    expect((await stored(s.documentId)).sets[0].reps).toBe(12);
  });

  describe('with only the database lock (both lock copies off)', () => {
    beforeAll(() => inProcessLocks(false));
    afterAll(() => inProcessLocks(true));

    it('two saves on the same revision: exactly one is written', async () => {
      const s = (await create()).body.data;
      const answers = await Promise.all([put(s.documentId, { sets: [set(0, 61)], ifSetsRev: 0 }), put(s.documentId, { sets: [set(0, 62)], ifSetsRev: 0 })]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await stored(s.documentId)).setsRev).toBe(1);
    });
  });
});

it('app-config answers setsPrecondition: true', async () => {
  expect((await request().get('/api/app-config')).body.setsPrecondition).toBe(true);
});

it('a session written before setsRev (null) reads 0 for ifSetsRev', async () => {
  const s = (await create()).body.data;
  await q(UID).update({ where: { documentId: s.documentId }, data: { setsRev: null } });
  expect((await put(s.documentId, { sets: [set(0, 57)], ifSetsRev: 0 })).status).toBe(200);
  expect((await stored(s.documentId)).setsRev).toBe(1);
});
