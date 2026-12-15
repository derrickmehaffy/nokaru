/**
 * More voice control under concurrency (docs/contracts/mcp-voice-control.md §3, §4, §7, §10; QA 3 on
 * #778). With the in-process queue off in both lock copies (as a second instance would see it), only
 * the database serializes the writers: the owner's advisory lock around the start request and every
 * live command, and the start request's unique `ownerId`. On SQLite (one connection) they pass by
 * construction; server-postgres is where they prove the lock.
 */
import { randomUUID } from 'node:crypto';

import { LIVE_COMMAND, LIVE_START } from '../../src/lib/mcp-areas';
import { liveWriters } from '../../src/lib/mcp-live';
import { SLOTS } from '../../src/shared/gym/equipment';
import { EXERCISE_LIBRARY } from '../../src/shared/gym/library';
import { voiceAddGated } from '../../src/shared/gym/live';
import type { AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { inProcessLocks } from '../helpers/locks';
import { BOTH, issueGrant, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
  inProcessLocks(false);
});
afterAll(async () => {
  inProcessLocks(true);
  await teardownStrapi();
});

const PLAN_IDS = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((s) => s.id)])
);
const ADDABLE = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((c) => c.id).filter((id) => !(SLOTS as readonly string[]).includes(id) && !voiceAddGated(id) && !PLAN_IDS.has(id));

const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });
const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);

/** A main-connector grant at gym write, as the registry hands it to a writer. */
async function mainGrant(u: McpUser): Promise<AccessGrant> {
  const g = await issueGrant(u, { gym: 'write' }, BOTH);
  return { userId: u.id, userDocumentId: u.documentId, grantId: g.grantId, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', scope: BOTH.split(' '), includeHealthConnect: false, areas: { gym: 'write' }, consentVersion: null, connector: 'main' } as unknown as AccessGrant;
}

const writer = (grant: AccessGrant, tool: string) => liveWriters(getStrapi())(grant, tool);

it('racing start requests leave exactly one row per user', async () => {
  const u = await seedUser('Rex Racestart');
  const grant = await mainGrant(u);
  const start = writer(grant, 'start_workout').startWorkout!;
  const answers = await Promise.all(Array.from({ length: 8 }, () => start({ clientId: randomUUID() })));
  expect(answers.every((a) => a.status === 'requested')).toBe(true);
  expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(1);
});

it('a session opening while a start request is stored leaves no request behind', async () => {
  const u = await seedUser('Oda Openrace');
  const grant = await mainGrant(u);
  const start = writer(grant, 'start_workout').startWorkout!;
  const snapshot = {
    sessionClientId: randomUUID(),
    openedAt: new Date(Date.now() - 60_000).toISOString(),
    version: 0,
    units: 'lb',
    current: null,
    next: null,
    restEndsAt: null,
    queue: [ref('leg-press', 1)],
    exercises: [{ exerciseId: 'leg-press', sets: [{ setIndex: 1, warmup: false, reps: 8, weight: 60, done: false }] }],
    accepts: ['finish', 'skip_lift', 'set_weight', 'add_lift'],
  };
  const [answer, opened] = await Promise.all([start({ clientId: randomUUID() }), put(u, snapshot)]);
  expect(opened.status).toBe(200);
  // Either the request came first and the opening PUT cleared it, or the session came first and
  // the request was refused: never a request left beside an open session
  expect(['requested', 'already_in_workout']).toContain(answer.status);
  expect(await q(LIVE_START).count({ where: { ownerId: u.id } })).toBe(0);
});

it('two parallel adds of one lift give one command and one refusal', async () => {
  const u = await seedUser('Ava Addrace');
  const grant = await mainGrant(u);
  expect(
    (
      await put(u, {
        sessionClientId: randomUUID(),
        openedAt: new Date(Date.now() - 60_000).toISOString(),
        version: 0,
        units: 'lb',
        current: null,
        next: null,
        restEndsAt: null,
        queue: [ref('leg-press', 1)],
        exercises: [{ exerciseId: 'leg-press', sets: [{ setIndex: 1, warmup: false, reps: 8, weight: 60, done: false }] }],
        accepts: ['add_lift'],
        added: 6,
      })
    ).status
  ).toBe(200);
  const add = writer(grant, 'add_lift').addLift!;
  const same = await Promise.all([add({ clientId: randomUUID(), exerciseId: ADDABLE[0] }), add({ clientId: randomUUID(), exerciseId: ADDABLE[0] })]);
  expect(same.map((a) => a.status).sort()).toEqual(['already_added', 'saved']);
  // At 7 (6 published and 1 pending), only one of two different adds queues
  const two = await Promise.all([add({ clientId: randomUUID(), exerciseId: ADDABLE[1] }), add({ clientId: randomUUID(), exerciseId: ADDABLE[2] })]);
  expect(two.map((a) => a.status).sort()).toEqual(['saved', 'too_many_added']);
  expect(await q(LIVE_COMMAND).count({ where: { ownerId: u.id, kind: 'add_lift' } })).toBe(2);
});

it('a log_set racing a confirmed end_workout is either before the finish or refused up front', async () => {
  for (let round = 0; round < 4; round++) {
    const u = await seedUser(`Fen Finishrace ${round}`);
    const grant = await mainGrant(u);
    // Only a warm-up left: warm-ups don't count as left, so the end may go through
    expect(
      (
        await put(u, {
          sessionClientId: randomUUID(),
          openedAt: new Date(Date.now() - 60_000).toISOString(),
          version: 0,
          units: 'lb',
          current: null,
          next: null,
          restEndsAt: null,
          queue: [ref('chest-press', 0)],
          exercises: [{ exerciseId: 'chest-press', sets: [{ setIndex: 0, warmup: true, reps: 10, weight: 20, done: false }] }],
          accepts: ['finish'],
        })
      ).status
    ).toBe(200);
    const log = writer(grant, 'log_set').logSet!;
    const end = writer(grant, 'end_workout').endWorkout!;
    const [logged, ended] = await Promise.all([log({ clientId: randomUUID(), reps: 10 }), end({ clientId: randomUUID(), confirm: true })]);
    expect(ended.status).toBe('saved');
    const rows = (await q(LIVE_COMMAND).findMany({ where: { ownerId: u.id }, orderBy: { id: 'asc' } })) as Array<{ kind: string }>;
    if (logged.status === 'saved') expect(rows.map((r) => r.kind)).toEqual(['set_done', 'finish']);
    else {
      expect(logged.status).toBe('ended');
      expect(rows.map((r) => r.kind)).toEqual(['finish']);
    }
  }
});
