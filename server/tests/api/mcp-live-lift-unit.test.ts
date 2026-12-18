/**
 * mcp-live-gym.md §2a: each lift's own unit in the live snapshot (PM option A; preferences.md §5).
 * Voice says a lift in its own unit; a spoken weight in another unit gets "that's about" first and
 * "Logged as" once applied; the cross-unit question; an older app's answers are unchanged.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { CONSENT_GYM_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { BOTH, HOST, MCP, issueGrant, q, seedUser, type McpUser } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const GYM_MCP = '/api/fitness/gym/mcp';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/** A grant on the gym connector, on its wording, and an access token for the gym resource. */
async function issueGym(u: McpUser, level: 'read' | 'write' | 'none' = 'write', opts: { consentVersion?: string; areas?: Record<string, string> } = {}) {
  const areas = opts.areas ?? { gym: level };
  const scope = level === 'write' ? BOTH : 'nokaru.read';
  const grant = await q(GRANT).create({
    data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope, includeHealthConnect: false, areas, ceiling: areas, connector: 'gym', consentVersion: opts.consentVersion ?? CONSENT_GYM_WORDING_VERSION },
  });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${GYM_MCP}`, scope, expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { raw, grantId: grant.id as number, documentId: grant.documentId as string };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
type Rpc = { status: number; result?: any; error?: { message: string } };
async function rpcAt(path: string, token: string, method: string, params: Record<string, unknown> = {}, name?: string): Promise<Rpc> {
  const req = request()
    .post(path)
    .set('Host', HOST)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28')
    .set('Mcp-Method', method);
  if (name) req.set('Mcp-Name', name);
  const res = await req.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }));
  if (res.status !== 200) return { status: res.status };
  return { status: 200, ...(JSON.parse(res.text) as object) };
}
const gym = (token: string, name: string, args: Record<string, unknown> = {}) => rpcAt(GYM_MCP, token, 'tools/call', { name, arguments: args }, name);
/** A tool's structured answer (never an isError). */
const said = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const answer = await gym(token, name, args);
  expect(answer.result?.isError).toBeFalsy();
  return answer.result.structuredContent as { say: string; status: string; current: Record<string, unknown> | null; next: Record<string, unknown> | null; pendingOnPhone: number; undid?: string };
};


const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });
/** A metric user's session: leg press is an lb lift (its own unit); chest press has none (kg, the snapshot's). */
const snap = (legPress = 45, over: Record<string, unknown> = {}, sessionClientId = randomUUID(), version = 0, firstDone = false) => ({
  sessionClientId,
  openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  version,
  units: 'kg',
  current: firstDone ? { exerciseId: 'leg-press', setIndex: 2, warmup: false, setNo: 2, setsInExercise: 2, reps: 8, weight: legPress, unit: 'lb' } : { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: legPress, unit: 'lb' },
  next: { exerciseId: 'chest-press', sets: 2, reps: 10, weight: 25 },
  restEndsAt: null,
  queue: [...(firstDone ? [] : [ref('leg-press', 1)]), ref('leg-press', 2), ref('chest-press', 4), ref('chest-press', 5)],
  exercises: [
    {
      exerciseId: 'leg-press',
      unit: 'lb',
      sets: [
        { setIndex: 1, warmup: false, reps: 8, weight: legPress, done: firstDone },
        { setIndex: 2, warmup: false, reps: 8, weight: legPress, done: false },
      ],
    },
    {
      exerciseId: 'chest-press',
      sets: [
        { setIndex: 4, warmup: false, reps: 10, weight: 25, done: false },
        { setIndex: 5, warmup: false, reps: 10, weight: 25, done: false },
      ],
    },
  ],
  accepts: ['set_weight'],
  ...over,
});
const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);
async function user(name: string) {
  const u = await seedUser(name);
  const g = await issueGym(u);
  return { u, g };
}

describe('each lift in its own unit (§2a)', () => {
  it('a lift with its own unit is said in it, unconverted; one without is in units', async () => {
    const { u, g } = await user('Uni Unitlift');
    expect((await put(u, snap(45))).status).toBe(200);
    const out = await said(g.raw, 'workout_status');
    expect(out.say).toContain('8 at 45 pounds');
    expect(out.current).toMatchObject({ weight: 45, unit: 'lb' });
    expect(out.next).toMatchObject({ exerciseId: 'chest-press', weight: 25, unit: 'kg' });
  });

  it('current or next disagreeing with its lift’s unit is 400 invalid_snapshot; a mixed snapshot is accepted', async () => {
    const { u } = await user('Cla Clash');
    const bad = snap(45);
    (bad.current as Record<string, unknown>).unit = 'kg';
    const res = await put(u, bad);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('invalid_snapshot');
    const badNext = snap(45, { next: { exerciseId: 'leg-press', sets: 1, reps: 8, weight: 45, unit: 'kg' } });
    expect((await put(u, badNext)).body.error.details.code).toBe('invalid_snapshot');
    expect((await put(u, snap(45))).status).toBe(200);
  });

  it('an older app (no unit anywhere): a spoken kg weight on an lb session is said as today, with no "about"', async () => {
    const { u, g } = await user('Old Oldapp');
    const old = snap(45, { units: 'lb', current: { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: 45 } });
    delete (old.exercises[0] as Record<string, unknown>).unit;
    expect((await put(u, old)).status).toBe(200);
    const out = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 20, unit: 'kg' });
    expect(out.say).toMatch(/^Saved 8 at 20 kilograms; /);
    expect(out.say).not.toMatch(/about/);
  });
});

describe('a weight said in another unit (§2a)', () => {
  it('log_set: the command carries it as said; the answer says "that’s about" in the lift’s unit, a whole number', async () => {
    const { u, g } = await user('Abo About');
    await put(u, snap(45));
    const clientId = randomUUID();
    const out = await said(g.raw, 'log_set', { clientId, reps: 8, weight: 20, unit: 'kg' });
    expect(out.status).toBe('saved');
    expect(out.say).toMatch(/^Saved 8 at 20 kilograms, that’s about 44 pounds; /);
    expect(out.say).not.toMatch(/[Ll]ogged as/);
    expect(await q('api::live-command.live-command').findOne({ where: { clientId } })).toMatchObject({ weight: 20, unit: 'kg' });
    // The same unit says one figure
    const same = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 7, weight: 45, unit: 'lb' });
    expect(same.say).toMatch(/^Saved 7 at 45 pounds; /);
  });

  it('the cross-unit question names the spoken figure once and the plan in the lift’s unit, above or below', async () => {
    const { u, g } = await user('Ask Asker');
    await put(u, snap(25));
    const above = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 20, unit: 'kg' });
    expect(above).toMatchObject({ status: 'needs_confirmation', say: 'You said 20 kilograms, about 44 pounds. That’s well above the planned 25 pounds. Log it?' });
    await put(u, snap(45, {}, randomUUID()));
    const below = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 5, unit: 'kg' });
    expect(below.say).toBe('You said 5 kilograms, about 11 pounds. That’s well below the planned 45 pounds. Log it?');
    // A same-unit slip is asked as today
    const same = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 450, unit: 'lb' });
    expect(same.say).toBe('450 pounds, not 45? Tell me to log it, or say the right weight.');
  });

  it('set_next_weight: the plausibility check is in the lift’s unit; the answer says both figures once', async () => {
    // set_next_weight is a voice-control tool on the main connector (mcp-voice-control.md §6)
    const u = await seedUser('Nex Nextweight');
    const main = await issueGrant(u, { gym: 'write' }, BOTH);
    const onMain = async (name: string, args: Record<string, unknown>) => {
      const res = await rpcAt(MCP, main.raw, 'tools/call', { name, arguments: args }, name);
      expect(res.result?.isError).toBeFalsy();
      return res.result.structuredContent as { say: string; status: string };
    };
    await put(u, snap(45));
    const caught = await onMain('set_next_weight', { clientId: randomUUID(), weight: 90, unit: 'kg' });
    expect(caught).toMatchObject({ status: 'needs_confirmation', say: 'You said 90 kilograms, about 198 pounds. That’s well above the planned 45 pounds. Change it?' });
    const ok = await onMain('set_next_weight', { clientId: randomUUID(), weight: 20, unit: 'kg' });
    expect(ok.status).toBe('saved');
    expect(ok.say).toContain('is now 20 kilograms, that’s about 44 pounds for the sets left');
  });

  it('once applied, the next answer starts with the stored figure once, from the phone’s snapshot', async () => {
    const { u, g } = await user('Bac Readback');
    const session = randomUUID();
    await put(u, snap(45, {}, session, 0));
    const clientId = randomUUID();
    await said(g.raw, 'log_set', { clientId, reps: 8, weight: 20, unit: 'kg' });
    // The phone converts and snaps 20 kg to its plates: 45 lb, and says so in its next snapshot
    expect((await request().post(`/api/me/live-commands/${clientId}/result`).set(as(u.token)).send({ status: 'applied' })).status).toBe(200);
    expect((await put(u, snap(45, {}, session, 1, true))).status).toBe(200);
    const first = await said(g.raw, 'workout_status');
    expect(first.say).toMatch(/^Logged as 45 pounds\. /);
    const again = await said(g.raw, 'workout_status');
    expect(again.say).not.toMatch(/Logged as/);
    // A same-unit set never gets it
    const same = randomUUID();
    await said(g.raw, 'log_set', { clientId: same, reps: 8, weight: 45, unit: 'lb' });
    await request().post(`/api/me/live-commands/${same}/result`).set(as(u.token)).send({ status: 'applied' });
    expect((await said(g.raw, 'workout_status')).say).not.toMatch(/Logged as/);
  });

  it('more than 100 applied same-unit sets never hide a later read-back (Security on #920)', async () => {
    const { u, g } = await user('Hun Hundred');
    const session = randomUUID();
    await put(u, snap(45, {}, session, 0, true));
    // 101 applied same-unit set_done rows on the done set, then an other-unit one
    const base = { ownerId: u.id, grantId: g.grantId, sessionClientId: session, kind: 'set_done', exerciseId: 'leg-press', setIndex: 1, reps: 8, status: 'applied', at: new Date() };
    for (let i = 0; i < 101; i += 1) await q('api::live-command.live-command').create({ data: { ...base, owner: u.id, clientId: randomUUID(), weight: 45, unit: 'lb' } });
    expect((await said(g.raw, 'workout_status')).say).not.toMatch(/Logged as/);
    await q('api::live-command.live-command').create({ data: { ...base, owner: u.id, clientId: randomUUID(), weight: 20, unit: 'kg' } });
    expect((await said(g.raw, 'workout_status')).say).toMatch(/^Logged as 45 pounds\. /);
  });
});

describe('QA 3’s survivors on #920', () => {
  it('L3: the next lift with its own unit is answered in it, unconverted', async () => {
    const { u, g } = await user('Nxt Nextunit');
    const s = snap(45);
    s.next = { exerciseId: 'chest-press', sets: 2, reps: 10, weight: 55, unit: 'lb' } as never;
    (s.exercises[1] as Record<string, unknown>).unit = 'lb';
    for (const set of s.exercises[1].sets) set.weight = 55;
    expect((await put(u, s)).status).toBe(200);
    expect((await said(g.raw, 'workout_status')).next).toMatchObject({ exerciseId: 'chest-press', weight: 55, unit: 'lb' });
  });

  it('L10: an older app’s set_next_weight in another unit never says "about"', async () => {
    const u = await seedUser('Old Oldweight');
    const main = await issueGrant(u, { gym: 'write' }, BOTH);
    const old = snap(45, { units: 'lb', current: { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: 45 } });
    delete (old.exercises[0] as Record<string, unknown>).unit;
    expect((await put(u, old)).status).toBe(200);
    const res = await rpcAt(MCP, main.raw, 'tools/call', { name: 'set_next_weight', arguments: { clientId: randomUUID(), weight: 20, unit: 'kg' } }, 'set_next_weight');
    const out = res.result.structuredContent as { say: string; status: string };
    expect(out.status).toBe('saved');
    expect(out.say).toContain('is now 20 kilograms for the sets left');
    expect(out.say).not.toMatch(/about/);
  });

  it('L12b: applied but not yet shown as done, nothing is said or marked; once shown, it is', async () => {
    const { u, g } = await user('Wai Waiting');
    const session = randomUUID();
    await put(u, snap(45, {}, session, 0));
    const clientId = randomUUID();
    await said(g.raw, 'log_set', { clientId, reps: 8, weight: 20, unit: 'kg' });
    await request().post(`/api/me/live-commands/${clientId}/result`).set(as(u.token)).send({ status: 'applied' });
    // The phone hasn't published the done set yet
    expect((await said(g.raw, 'workout_status')).say).not.toMatch(/Logged as/);
    expect(await q('api::live-command.live-command').findOne({ where: { clientId } })).toMatchObject({ reportedAt: null });
    await put(u, snap(45, {}, session, 1, true));
    expect((await said(g.raw, 'workout_status')).say).toMatch(/^Logged as 45 pounds\. /);
  });

  it('two read-backs at once say both figures, oldest first', async () => {
    const { u, g } = await user('Two Twoback');
    const session = randomUUID();
    await put(u, snap(45, {}, session, 0));
    const a = randomUUID();
    const b = randomUUID();
    await said(g.raw, 'log_set', { clientId: a, reps: 8, weight: 20, unit: 'kg' });
    await said(g.raw, 'log_set', { clientId: b, reps: 8, weight: 23, unit: 'kg', confirm: true });
    for (const id of [a, b]) await request().post(`/api/me/live-commands/${id}/result`).set(as(u.token)).send({ status: 'applied' });
    const both = snap(45, { current: null, queue: [ref('chest-press', 4), ref('chest-press', 5)] }, session, 1, true);
    both.exercises[0].sets[1] = { ...both.exercises[0].sets[1], weight: 50, done: true };
    expect((await put(u, both)).status).toBe(200);
    expect((await said(g.raw, 'workout_status')).say).toMatch(/^Logged as 45 pounds and 50 pounds\. /);
  });
});

describe('app-config (§2a)', () => {
  it('answers liveLiftUnit: true', async () => {
    expect((await request().get('/api/app-config')).body.liveLiftUnit).toBe(true);
  });
});
