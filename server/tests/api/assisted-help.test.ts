/**
 * #1125 (owner feedback 2026-12-21): on an assisted lift the weight is help, so more is easier. The
 * connector's next-session hint takes help off as progress and backs off to more help, and marks the
 * lift `help: true` in get_next_session and list_workouts. Synthetic users and figures.
 */
import { TYPES } from '../helpers/fixtures';
import { callTool, issueGrant, okOf, seedUser, type McpUser } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const day = (n: number) => `2026-08-${String(n).padStart(2, '0')}`;
/** A working set of the pull-down slot, done on the assisted pull-up machine (`weight` kg of help). */
const pull = (setIndex: number, weight: number, reps: number) => ({ exerciseId: 'lat-pulldown', swapId: 'assisted-pullup', setIndex, warmup: false, weight, unit: 'kg', reps, done: true });
const post = (u: McpUser, n: number, seq: number, sets: unknown[]) =>
  request().post(session.path).set(as(u.token)).send({ data: { ...session.input(), localDate: day(n), startedAt: `${day(n)}T17:00:00.000Z`, sequenceNo: seq, planWeek: 1, sets, cardio: [] } });
type Next = { exercises: Array<{ slot: string | null; exercise: string | null; hint: { type: string; nextWeight?: number } | null; help?: true }> };
const nextOf = async (u: McpUser) => {
  const { raw } = await issueGrant(u, { gym: 'read' }, 'nokaru.read');
  return okOf(await callTool(raw, 'get_next_session', {})) as Next;
};

describe('get_next_session on an assisted lift (#1125)', () => {
  it('the top of the range takes help off, never adds it; the lift is marked help', async () => {
    const u = await seedUser('Hal Helpful');
    expect((await post(u, 2, 1, [pull(0, 40, 12), pull(1, 40, 12)])).status).toBe(201);
    const pullDown = (await nextOf(u)).exercises.find((e) => e.slot === 'lat-pulldown')!;
    expect(pullDown.exercise).toBe('assisted-pullup');
    expect(pullDown.hint).toMatchObject({ type: 'reduceAssist', nextWeight: 37.5 });
    expect(pullDown.help).toBe(true);
  });

  it('after less help with reps short, it backs off to the previous session’s least help', async () => {
    const u = await seedUser('Bea Backoff');
    // Earlier: 40 and 50 kg of help (its top is the least help, 40); then 37.5 kg (harder), reps short
    expect((await post(u, 3, 1, [pull(0, 50, 12), pull(1, 40, 12)])).status).toBe(201);
    expect((await post(u, 4, 2, [pull(0, 37.5, 6), pull(1, 37.5, 6)])).status).toBe(201);
    const pullDown = (await nextOf(u)).exercises.find((e) => e.slot === 'lat-pulldown')!;
    expect(pullDown.hint).toMatchObject({ type: 'backOff', nextWeight: 40 });
  });

  it('a loaded lift is unmarked', async () => {
    const u = await seedUser('Lou Loaded');
    expect((await post(u, 5, 1, [{ exerciseId: 'leg-press', swapId: null, setIndex: 0, warmup: false, weight: 60, unit: 'kg', reps: 12, done: true }])).status).toBe(201);
    const legPress = (await nextOf(u)).exercises.find((e) => e.slot === 'leg-press')!;
    expect(legPress).not.toHaveProperty('help');
  });
});

describe('list_workouts (#1125)', () => {
  it('an assisted lift is marked help; a loaded one isn’t', async () => {
    const u = await seedUser('Lia Listhelp');
    expect((await post(u, 6, 1, [pull(0, 40, 10), { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 60, unit: 'kg', reps: 10, done: true }])).status).toBe(201);
    const { raw } = await issueGrant(u, { gym: 'read' }, 'nokaru.read');
    const out = okOf(await callTool(raw, 'list_workouts', { from: day(6), to: day(6) })) as { sessions: Array<{ exercises: Array<{ exercise: string | null; help?: true }> }> };
    const byId = new Map(out.sessions[0].exercises.map((e) => [e.exercise, e]));
    expect(byId.get('assisted-pullup')?.help).toBe(true);
    expect(byId.get('leg-press')).not.toHaveProperty('help');
  });
});
