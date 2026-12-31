/**
 * gym.md "CardioBlock": the additive `speedUnit` ('mph' | 'km/h', null or absent = unknown). Stored as
 * sent, kept on a PUT that omits it (an older app), cleared by null, refused when not one of the two,
 * and shown by `list_workouts` next to `speed`. Figures are made up.
 */
import { randomUUID } from 'node:crypto';

import { TYPES } from '../helpers/fixtures';
import { callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = session.path;
const UID = 'api::workout-session.workout-session';

let A: McpUser;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  A = await seedUser('Vee Speed');
});
afterAll(async () => {
  await teardownStrapi();
});

const block = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, minutes: 11, inclinePct: 3.5, speed: 4.3, ...extra });
const create = async (cardio: unknown[]) => {
  const res = await request().post(PATH).set(as(A.token)).send({ data: { ...session.input(), cardio } });
  expect(res.status).toBe(201);
  return res.body.data as { documentId: string; cardio: Array<Record<string, unknown>> };
};
const put = (id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(A.token)).send({ data });
const storedCardio = async (documentId: string) => ((await getStrapi().db.query(UID).findOne({ where: { documentId }, select: ['cardio'] })) as { cardio: Array<Record<string, unknown>> }).cardio;

describe('cardio speedUnit on a workout session', () => {
  it('mph and km/h are stored and answered; a block without one is still fine', async () => {
    const s = await create([block('warmup', { speedUnit: 'mph' }), block('finisher', { speedUnit: 'km/h', speed: 6.1 }), block('incline_walk')]);
    expect(s.cardio.map((b) => b.speedUnit ?? null)).toEqual(['mph', 'km/h', null]);
    expect((await storedCardio(s.documentId)).map((b) => b.speedUnit ?? null)).toEqual(['mph', 'km/h', null]);
  });

  it.each([['kph'], ['MPH'], ['m/s'], [''], [7]])('a speedUnit of %p is refused with 400 and nothing is stored', async (speedUnit) => {
    const before = await q(UID).count({ where: { owner: { id: A.id } } });
    const res = await request().post(PATH).set(as(A.token)).send({ data: { ...session.input(), cardio: [block('warmup', { speedUnit })] } });
    expect(res.status).toBe(400);
    expect(await q(UID).count({ where: { owner: { id: A.id } } })).toBe(before);
    const s = await create([block('warmup', { speedUnit: 'mph' })]);
    expect((await put(s.documentId, { cardio: [block('warmup', { speedUnit })] })).status).toBe(400);
    expect((await storedCardio(s.documentId))[0].speedUnit).toBe('mph');
  });

  it('a PUT that omits it (an older app) keeps the stored one at the same index and kind; null clears it; a changed kind gets none', async () => {
    const s = await create([block('warmup', { speedUnit: 'km/h' }), block('finisher', { speedUnit: 'mph' })]);
    expect((await put(s.documentId, { cardio: [block('warmup', { minutes: 13 }), block('finisher', { minutes: 9 })] })).status).toBe(200);
    expect((await storedCardio(s.documentId)).map((b) => [b.minutes, b.speedUnit])).toEqual([
      [13, 'km/h'],
      [9, 'mph'],
    ]);
    expect((await put(s.documentId, { cardio: [block('warmup', { speedUnit: null }), block('incline_walk')] })).status).toBe(200);
    expect((await storedCardio(s.documentId)).map((b) => b.speedUnit ?? null)).toEqual([null, null]);
  });
});

describe('list_workouts shows the unit next to speed', () => {
  it('speedUnit is the stored unit, or null when unknown', async () => {
    const u = await seedUser('Wren Walk');
    const raw = (await issueGrant(u, { gym: 'read' })).raw;
    const day = '2026-11-21';
    await q(UID).create({
      data: {
        owner: u.id,
        clientId: randomUUID(),
        localDate: day,
        startedAt: `${day}T08:00:00.000Z`,
        endedAt: `${day}T09:00:00.000Z`,
        sequenceNo: 1,
        planWeek: 1,
        sets: [],
        cardio: [block('warmup', { speedUnit: 'mph' }), block('finisher', { speedUnit: 'km/h', speed: 6.1 }), block('incline_walk'), block('warmup', { speedUnit: 'furlongs' })],
      },
    });
    const out = okOf(await callTool(raw, 'list_workouts', { from: day, to: day })) as { sessions: Array<{ cardio: Array<{ speed: number | null; speedUnit: string | null }> }> };
    // a stored block that fails the shared schema is left out, as for any bad block
    expect(out.sessions[0].cardio.map((c) => [c.speed, c.speedUnit])).toEqual([
      [4.3, 'mph'],
      [6.1, 'km/h'],
      [4.3, null],
    ]);
  });
});
