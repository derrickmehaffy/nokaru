/**
 * Rating a set by voice (docs/contracts/mcp-voice-control.md §13): `log_set`'s optional rating and
 * the `rate_set` tool, on the main connector at `gym: write`. Both gates (the build's `accepts`, the
 * user's synced `rateSets`) answer their sentence and store nothing about the rating; the commands
 * the phone reads; the target; warm-ups; the change rows. Synthetic data.
 */
import { randomUUID } from 'node:crypto';

import { LIVE_COMMAND } from '../../src/lib/mcp-areas';
import { BOTH, callTool, errorOf, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const CHANGE = 'api::mcp-change.mcp-change';
const PROFILE = 'plugin::end-users.profile';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

type Said = { say: string; status: string };
const said = async (raw: string, name: string, args: Record<string, unknown> = {}) => okOf(await callTool(raw, name, args)) as Said;
const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });

/** Leg press: a warm-up (current) then 2 working sets at 60 lb. */
const snap = (over: Record<string, unknown> = {}) => ({
  sessionClientId: randomUUID(),
  openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  version: 0,
  units: 'lb',
  current: { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: 60 },
  next: null,
  restEndsAt: null,
  queue: [ref('leg-press', 1), ref('leg-press', 2)],
  exercises: [
    {
      exerciseId: 'leg-press',
      sets: [
        { setIndex: 0, warmup: true, reps: 10, weight: 30, done: true },
        { setIndex: 1, warmup: false, reps: 8, weight: 60, done: false },
        { setIndex: 2, warmup: false, reps: 8, weight: 60, done: false },
      ],
    },
  ],
  accepts: ['finish', 'skip_lift', 'set_weight', 'add_lift', 'rate_set'],
  added: 0,
  ...over,
});

const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);
const commandsOf = (u: McpUser) => q(LIVE_COMMAND).findMany({ where: { ownerId: u.id }, orderBy: { id: 'asc' } });
const pendingOf = async (u: McpUser, session: string) => (await request().get(`/api/me/live-commands?session=${session}&status=pending`).set(as(u.token))).body.commands as Array<Record<string, unknown>>;

/** The synced preference, written as the app's PATCH would once the key exists (the app's #950 PR). */
async function rateSets(u: McpUser, on: boolean) {
  const profile = (await getStrapi().plugin('end-users').service('profile').findForUser(u.documentId, { fields: ['documentId', 'preferences'] })) as { documentId: string; preferences?: Record<string, unknown> | null };
  await q(PROFILE).update({ where: { documentId: profile.documentId }, data: { preferences: { ...(profile.preferences ?? {}), rateSets: on } } });
}

async function inWorkout(name: string, opts: { rating?: boolean; over?: Record<string, unknown> } = {}) {
  const u = await seedUser(name);
  const g = await issueGrant(u, { gym: 'write' }, BOTH);
  const s = snap(opts.over);
  expect((await put(u, s)).status).toBe(200);
  if (opts.rating !== false) await rateSets(u, true);
  return { u, g, s };
}

describe('the gates (§13)', () => {
  it('a build that doesn’t list rate_set: update_app, nothing stored; log_set logs the set alone and says why', async () => {
    const { u, g, s } = await inWorkout('Rhea Oldbuild', { over: { accepts: ['finish'] } });
    expect((await said(g.raw, 'rate_set', { clientId: randomUUID(), effort: 'hard' })).status).toBe('update_app');
    expect(await commandsOf(u)).toHaveLength(0);
    const a = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, effort: 'hard' });
    expect(a.status).toBe('saved');
    expect(a.say).toContain('Update Nokaru to rate sets.');
    expect((await pendingOf(u, s.sessionClientId)).map((c) => c.kind)).toEqual(['set_done']);
  });

  it('rateSets not on: rating_off, nothing stored; log_set logs the set alone and says why', async () => {
    const { u, g, s } = await inWorkout('Rory Rateoff', { rating: false });
    expect((await said(g.raw, 'rate_set', { clientId: randomUUID(), tag: 'drop' })).status).toBe('rating_off');
    expect(await commandsOf(u)).toHaveLength(0);
    const a = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, tag: 'failure' });
    expect(a.say).toContain('Rating sets is off in Nokaru.');
    expect((await pendingOf(u, s.sessionClientId)).map((c) => c.kind)).toEqual(['set_done']);
    await rateSets(u, false);
    expect((await said(g.raw, 'rate_set', { clientId: randomUUID(), effort: 'ok' })).status).toBe('rating_off');
  });
});

describe('log_set with a rating', () => {
  it('appends set_done then rate_set for the same set; the phone reads only the fields sent', async () => {
    const { u, g, s } = await inWorkout('Lena Logrates');
    const a = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, effort: 'hard' });
    expect(a.say).toContain('Rated hard.');
    const feed = await pendingOf(u, s.sessionClientId);
    expect(feed.map((c) => c.kind)).toEqual(['set_done', 'rate_set']);
    expect(feed[1]).toMatchObject({ expectedSet: ref('leg-press', 1), reps: null, weight: null, unit: null, effort: 'hard' });
    expect(feed[1]).not.toHaveProperty('tag');
    // An ordinary command never carries the new fields (an older app's strict parse)
    expect(feed[0]).not.toHaveProperty('effort');
    expect(feed[0]).not.toHaveProperty('tag');
  });

  it('a warm-up is logged but not rated', async () => {
    const warm = { exerciseId: 'leg-press', setIndex: 0, warmup: true, setNo: 1, setsInExercise: 2, reps: 10, weight: 30 };
    const { u, g, s } = await inWorkout('Wade Warmup', {
      over: {
        current: warm,
        queue: [ref('leg-press', 0), ref('leg-press', 1), ref('leg-press', 2)],
        exercises: [{ exerciseId: 'leg-press', sets: [{ setIndex: 0, warmup: true, reps: 10, weight: 30, done: false }, { setIndex: 1, warmup: false, reps: 8, weight: 60, done: false }, { setIndex: 2, warmup: false, reps: 8, weight: 60, done: false }] }],
      },
    });
    const a = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 10, effort: 'easy' });
    expect(a.say).toContain('Warm-up sets aren’t rated.');
    expect((await pendingOf(u, s.sessionClientId)).map((c) => c.kind)).toEqual(['set_done']);
  });
});

describe('the read-back (§13)', () => {
  it('silent when the phone shows the rating sent; one sentence when it shows another, then marked', async () => {
    const { u, g, s } = await inWorkout('Rita Readback');
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, effort: 'hard' });
    const feed = await pendingOf(u, s.sessionClientId);
    for (const c of feed) expect((await request().post(`/api/me/live-commands/${c.clientId}/result`).set(as(u.token)).send({ status: 'applied' })).status).toBe(200);
    const shown = (effort: string) => ({
      ...s,
      version: 1,
      current: { exerciseId: 'leg-press', setIndex: 2, warmup: false, setNo: 2, setsInExercise: 2, reps: 8, weight: 60 },
      queue: [ref('leg-press', 2)],
      exercises: [{ exerciseId: 'leg-press', sets: [s.exercises[0].sets[0], { ...s.exercises[0].sets[1], done: true, effort }, s.exercises[0].sets[2]] }],
    });
    expect((await put(u, shown('ok'))).status).toBe(200);
    const a = await said(g.raw, 'workout_status');
    expect(a.say).toContain('The app shows that set as OK.');
    expect((await said(g.raw, 'workout_status')).say).not.toContain('The app shows');
    const rows = await q(LIVE_COMMAND).findMany({ where: { ownerId: u.id, kind: 'rate_set' } });
    expect(rows[0].reportedAt).not.toBeNull();
  });
});

describe('the rate_set tool', () => {
  it('rates this grant’s last logged set; absent keeps, null clears; a change row with ids only', async () => {
    const { u, g, s } = await inWorkout('Tia Tagger');
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    // Different reps: the same numbers within a minute ask first (the retry guard) and log nothing
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 7 })).status).toBe('saved');
    const a = await said(g.raw, 'rate_set', { clientId: randomUUID(), tag: 'drop' });
    expect(a.status).toBe('saved');
    expect(a.say).toContain('a drop set');
    const b = await said(g.raw, 'rate_set', { clientId: randomUUID(), effort: null });
    expect(b.say).toContain('no effort');
    const rates = (await pendingOf(u, s.sessionClientId)).filter((c) => c.kind === 'rate_set');
    expect(rates).toHaveLength(2);
    expect(rates[0]).toMatchObject({ expectedSet: ref('leg-press', 2), tag: 'drop' });
    expect(rates[0]).not.toHaveProperty('effort');
    expect(rates[1]).toMatchObject({ expectedSet: ref('leg-press', 2), effort: null });
    expect(rates[1]).not.toHaveProperty('tag');
    const rows = await q(CHANGE).findMany({ where: { owner: { id: u.id }, tool: 'rate_set' } });
    expect(rows).toHaveLength(2);
    expect(rows[0].snapshot).toBeNull();
  });

  it('with no set logged by this connection: nothing_to_rate, nothing stored; neither field is refused', async () => {
    const { u, g } = await inWorkout('Nico Noset');
    expect((await said(g.raw, 'rate_set', { clientId: randomUUID(), effort: 'hard' })).status).toBe('nothing_to_rate');
    expect(await commandsOf(u)).toHaveLength(0);
    expect(errorOf(await callTool(g.raw, 'rate_set', { clientId: randomUUID() }))).toMatch(/Nothing was saved/);
  });

  it('an undone set isn’t a target', async () => {
    const { u, g } = await inWorkout('Una Undid');
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    await said(g.raw, 'undo_last', { clientId: randomUUID() });
    expect((await said(g.raw, 'rate_set', { clientId: randomUUID(), effort: 'hard' })).status).toBe('nothing_to_rate');
    expect((await commandsOf(u)).filter((c: { kind: string }) => c.kind === 'rate_set')).toHaveLength(0);
  });

  it('a repeated clientId answers the first result and stores nothing more', async () => {
    const { u, g } = await inWorkout('Remy Resend');
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    const id = randomUUID();
    await said(g.raw, 'rate_set', { clientId: id, effort: 'hard' });
    expect((await said(g.raw, 'rate_set', { clientId: id, effort: 'hard' })).status).toBe('saved');
    expect((await commandsOf(u)).filter((c: { kind: string }) => c.kind === 'rate_set')).toHaveLength(1);
  });
});
