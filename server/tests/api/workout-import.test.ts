/**
 * Imported lift history (docs/contracts/gym.md "Imported sessions", #955): POST
 * /api/workout-sessions/import stores the owner's sessions all or nothing, idempotent on clientId,
 * restoring removed imports; importedFrom is write-once; the daily cap; the end-user JWT only; the
 * connector's next session and "last time" never let an import take over. Synthetic data.
 */
import { randomUUID } from 'node:crypto';

import { latestSessionFirst } from '../../src/mcp-tools/workouts';
import { callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const SESSION = 'api::workout-session.workout-session';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const yearsAgo = (n: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.toISOString().slice(0, 10);
};
const imported = (over: Record<string, unknown> = {}) => {
  const localDate = (over.localDate as string | undefined) ?? yearsAgo(3);
  return {
    clientId: randomUUID(),
    localDate,
    startedAt: `${localDate}T09:00:00.000Z`,
    endedAt: `${localDate}T10:00:00.000Z`,
    sequenceNo: 1,
    planWeek: 1,
    sets: [{ exerciseId: 'leg-press', swapId: null, setIndex: 0, warmup: false, weight: 90, unit: 'lb', reps: 8, done: true }],
    cardio: [],
    notes: null,
    importedFrom: 'strong',
    ...over,
  };
};
const post = (u: McpUser, sessions: unknown[]) => request().post('/api/workout-sessions/import').set(as(u.token)).send({ sessions });
const storedOf = (u: McpUser) => q(SESSION).findMany({ where: { owner: { id: u.id } } });

describe('POST /api/workout-sessions/import', () => {
  it('creates, then answers exists for the same ids; the sync reads importedFrom, never importedAt', async () => {
    const u = await seedUser('Ivy Importer');
    const batch = [imported(), imported({ importedFrom: 'hevy' })];
    const first = await post(u, batch);
    expect(first.status).toBe(200);
    expect(first.body.results.map((r: { status: string }) => r.status)).toEqual(['created', 'created']);
    const again = await post(u, [...batch, imported()]);
    expect(again.body.results.map((r: { status: string }) => r.status)).toEqual(['exists', 'exists', 'created']);
    expect(await storedOf(u)).toHaveLength(3);
    const pulled = await request().get('/api/workout-sessions').set(as(u.token));
    expect(pulled.body.data.map((s: { importedFrom: string }) => s.importedFrom).sort()).toEqual(['hevy', 'strong', 'strong']);
    expect(pulled.body.data[0]).not.toHaveProperty('importedAt');
  });

  it('all or nothing: one bad session refuses the batch with its index; nothing stored', async () => {
    const u = await seedUser('Abe Allornone');
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ sequenceNo: 2 }, 'sequenceNo'],
      [{ planWeek: 3 }, 'planWeek'],
      [{ importedFrom: null }, 'importedFrom'],
      [{ gymId: 'abc123' }, 'gymId'],
      [{ repeatOf: randomUUID() }, 'repeatOf'],
      // supersets.md §3 (QA 3 on #1061): an import carries no groups
      [{ supersets: [{ exerciseIds: ['leg-press', 'chest-press'] }] }, 'supersets'],
      [{ localDate: '2009-12-31', startedAt: '2009-12-31T09:00:00.000Z', endedAt: null }, 'localDate'],
      [{ sets: [{ exerciseId: 'Bench Press (Barbell)', swapId: null, setIndex: 0, warmup: false, weight: 90, unit: 'lb', reps: 8, done: true }] }, 'sets'],
      [{ sets: [{ exerciseId: 'leg-press', swapId: 'not a lift', setIndex: 0, warmup: false, weight: 90, unit: 'lb', reps: 8, done: true }] }, 'sets'],
    ];
    for (const [over, field] of bad) {
      const res = await post(u, [imported(), imported(over)]);
      expect([field, res.status, res.body.error?.details?.code, res.body.error?.details?.index]).toEqual([field, 400, 'invalid_import', 1]);
      expect(res.body.error.details.issues[0].path[0]).toBe(field);
    }
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    expect((await post(u, [imported({ localDate: future, startedAt: `${future}T09:00:00.000Z`, endedAt: null })])).status).toBe(400);
    const dup = imported();
    expect((await post(u, [dup, dup])).body.error.details).toMatchObject({ code: 'invalid_import', index: 1 });
    expect((await post(u, Array.from({ length: 101 }, () => imported()))).status).toBe(400);
    expect((await post(u, [])).status).toBe(400);
    expect(await storedOf(u)).toHaveLength(0);
  });

  it('another account’s clientId refuses the batch with 409; nothing stored', async () => {
    const a = await seedUser('Ann Owner');
    const b = await seedUser('Bo Other');
    const s = imported();
    expect((await post(a, [s])).status).toBe(200);
    const res = await post(b, [imported(), { ...imported(), clientId: s.clientId }]);
    expect([res.status, res.body.error?.details?.code, res.body.error?.details?.index]).toEqual([409, 'client_id_taken', 1]);
    expect(await storedOf(b)).toHaveLength(0);
  });

  it('a removed import comes back on re-import (restored); a deleted Nokaru session’s id is refused', async () => {
    const u = await seedUser('Rae Restore');
    const s = imported();
    const [made] = (await post(u, [s])).body.results;
    expect((await request().put(`/api/workout-sessions/${made.documentId}`).set(as(u.token)).send({ data: { deletedAt: new Date().toISOString() } })).status).toBe(200);
    const back = await post(u, [s]);
    expect(back.body.results[0]).toMatchObject({ status: 'restored', documentId: made.documentId });
    expect((await q(SESSION).findOne({ where: { documentId: made.documentId } })).deletedAt).toBeNull();
    // A Nokaru session the user deleted is never brought back by an import
    const own = await request()
      .post('/api/workout-sessions')
      .set(as(u.token))
      .send({ data: { ...imported(), importedFrom: undefined, localDate: new Date().toISOString().slice(0, 10), startedAt: new Date().toISOString(), endedAt: null } });
    expect(own.status).toBe(201);
    const ownId = own.body.data.clientId as string;
    await request().put(`/api/workout-sessions/${own.body.data.documentId}`).set(as(u.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect((await post(u, [imported({ clientId: ownId })])).body.error?.details?.code).toBe('client_id_taken');
  });

  it('the daily cap refuses the whole batch with retryAfter; exists answers don’t count', async () => {
    const u = await seedUser('Cap Capped');
    getStrapi().config.set('api.import.perDay', 3);
    try {
      const first = [imported(), imported()];
      expect((await post(u, first)).status).toBe(200);
      const over = await post(u, [imported(), imported()]);
      expect([over.status, over.body.error?.details?.code]).toEqual([429, 'import_daily_limit']);
      expect(over.body.error.details.retryAfter).toBeGreaterThan(0);
      expect(Number(over.headers['retry-after'])).toBe(over.body.error.details.retryAfter);
      expect(await storedOf(u)).toHaveLength(2);
      // Re-sending what's saved, plus one: within the cap
      expect((await post(u, [...first, imported()])).status).toBe(200);
    } finally {
      getStrapi().config.set('api.import.perDay', undefined);
    }
  });

  it('an MCP access token is refused', async () => {
    const u = await seedUser('Mo Mcp');
    const { raw } = await issueGrant(u, { gym: 'write' });
    const res = await request().post('/api/workout-sessions/import').set({ Authorization: `Bearer ${raw}` }).send({ sessions: [imported()] });
    expect([401, 403]).toContain(res.status);
    expect(await storedOf(u)).toHaveLength(0);
  });
});

describe('importedFrom is write-once (ordinary sync)', () => {
  it('an ordinary create can’t set it; a PUT can’t change it; a PUT without it keeps it', async () => {
    const u = await seedUser('Wes Writeonce');
    const today = new Date().toISOString().slice(0, 10);
    const plain = { ...imported(), localDate: today, startedAt: new Date().toISOString(), endedAt: null };
    const res = await request().post('/api/workout-sessions').set(as(u.token)).send({ data: plain });
    expect([res.status, res.body.error?.details?.code]).toEqual([400, 'imported_from_import_only']);
    const [made] = (await post(u, [imported()])).body.results;
    const put = (data: Record<string, unknown>) => request().put(`/api/workout-sessions/${made.documentId}`).set(as(u.token)).send({ data });
    expect((await put({ importedFrom: 'hevy' })).body.error?.details?.code).toBe('imported_from_fixed');
    expect((await put({ importedFrom: null })).body.error?.details?.code).toBe('imported_from_fixed');
    expect((await put({ importedFrom: 'strong' })).status).toBe(200);
    expect((await put({ notes: 'Felt good' })).status).toBe(200);
    expect((await q(SESSION).findOne({ where: { documentId: made.documentId } })).importedFrom).toBe('strong');
  });
});

describe('imports never take over the plan or "last time"', () => {
  it('the order: Nokaru sessions first, then imports by startedAt', () => {
    const rows = [
      { importedFrom: 'strong', sequenceNo: 1, startedAt: '2026-12-01T09:00:00Z' },
      { importedFrom: null, sequenceNo: 1, startedAt: '2025-01-01T09:00:00Z' },
      { importedFrom: 'hevy', sequenceNo: 1, startedAt: '2026-12-10T09:00:00Z' },
      { importedFrom: null, sequenceNo: 4, startedAt: '2025-02-01T09:00:00Z' },
    ];
    expect([...rows].sort(latestSessionFirst).map((r) => `${r.importedFrom ?? 'nokaru'}:${r.startedAt.slice(0, 10)}`)).toEqual([
      'nokaru:2025-02-01',
      'nokaru:2025-01-01',
      'hevy:2026-12-10',
      'strong:2026-12-01',
    ]);
  });

  it('get_next_session ignores imports for the next session; list_workouts shows importedFrom', async () => {
    const u = await seedUser('Nia Nextsession');
    const g = await issueGrant(u, { gym: 'read' });
    await post(u, [imported(), imported()]);
    const next = okOf(await callTool(g.raw, 'get_next_session', {})) as { sequenceNo: number };
    expect(next.sequenceNo).toBe(1);
    const date = yearsAgo(3);
    const listed = okOf(await callTool(g.raw, 'list_workouts', { from: date, to: date })) as { sessions: Array<{ importedFrom: string | null }> };
    expect(listed.sessions.map((s) => s.importedFrom)).toEqual(['strong', 'strong']);
  });
});
