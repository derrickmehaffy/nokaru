/**
 * lib/dumbbell-halving.ts on a database (1.9.1): the owner's earlier two-dumbbell sets are halved
 * once, past the cutoff; nothing else changes; a second run changes nothing.
 */
import { randomUUID } from 'node:crypto';

import cronTasks from '../../config/cron-tasks';
import { halveTwoDumbbellWeights } from '../../src/lib/dumbbell-halving';
import { q, seedUser } from '../helpers/mcp';
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

const SESSION = 'api::workout-session.workout-session';
const CUTOFF = '2026-12-20T12:00:00.000Z';
const AFTER = new Date('2026-12-20T13:00:00.000Z');
const marker = () => getStrapi().store({ type: 'core', name: 'nokaru', key: 'dumbbell-halving-migration' });

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(async () => {
  await marker().delete({});
});

type Set = { exerciseId: string; swapId: string | null; setIndex: number; warmup: boolean; weight: number; unit: 'lb' | 'kg'; reps: number; done: boolean; doneAt: string | null; hr: null };
const set = (exerciseId: string, weight: number, over: Partial<Set> = {}): Set => ({ exerciseId, swapId: null, setIndex: 10, warmup: false, weight, unit: 'lb', reps: 10, done: true, doneAt: null, hr: null, ...over });

async function session(owner: number, day: string, sets: Set[], over: Record<string, unknown> = {}) {
  return (await q(SESSION).create({
    data: { owner, clientId: randomUUID(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sequenceNo: 1, planWeek: 1, sets, cardio: [], ...over },
  })) as { id: number; updatedAt: string };
}
const setsOf = async (id: number) => ((await q(SESSION).findOne({ where: { id }, select: ['sets'] })) as { sets: Set[] }).sets;
const weights = async (id: number) => (await setsOf(id)).map((s) => s.weight);

it('halves two-dumbbell sets logged before the cutoff, once; leaves one-dumbbell, barbell, machine and later sets alone', async () => {
  const u = await seedUser('Hal Halving');
  const before = await session(u.id, '2026-12-10', [
    set('db-bench', 50, { setIndex: 0, warmup: true }),
    set('db-bench', 70),
    set('hammer-curl', 35, { unit: 'kg', setIndex: 11 }),
    set('chest-press', 90, { swapId: 'incline-db-press', setIndex: 12 }),
    set('goblet-squat', 40, { setIndex: 13 }),
    set('db-row', 45, { setIndex: 14 }),
    set('barbell-bench-press', 135, { setIndex: 15 }),
    set('leg-press', 180, { setIndex: 16 }),
  ]);
  const later = await session(u.id, '2026-12-21', [set('db-bench', 35)]);
  const mixed = await session(u.id, '2026-12-20', [set('db-curl', 30, { doneAt: '2026-12-20T11:59:00.000Z' }), set('db-curl', 15, { setIndex: 11, doneAt: '2026-12-20T12:01:00.000Z' })]);
  const deleted = await session(u.id, '2026-12-09', [set('db-bench', 60)], { deletedAt: '2026-12-11T00:00:00.000Z' });
  const info = jest.spyOn(getStrapi().log, 'info');
  try {
    const result = await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF);
    expect(result).toMatchObject({ ran: true });
    expect(await weights(before.id)).toEqual([25, 35, 17.5, 45, 40, 45, 135, 180]);
    expect((await setsOf(before.id))[2].unit).toBe('kg');
    expect(await weights(later.id)).toEqual([35]);
    expect(await weights(mixed.id)).toEqual([15, 15]);
    expect(await weights(deleted.id)).toEqual([60]);
    // Counts only, never a weight
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('[migration] halved'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/\b(25|35|17\.5|45|70|50)\b/);
  } finally {
    info.mockRestore();
  }
});

it('relabels chest-press db-bench sets from before barbell bench was offered (#810) to barbell bench, unhalved; later or other db-bench sets halve', async () => {
  const u = await seedUser('Bea Benchlabel');
  const early = await session(u.id, '2026-12-10', [
    set('chest-press', 95, { swapId: 'db-bench', setIndex: 0, warmup: true }),
    set('chest-press', 135, { swapId: 'db-bench' }),
    set('db-bench', 70, { setIndex: 12 }),
  ]);
  const late = await session(u.id, '2026-12-17', [set('chest-press', 60, { swapId: 'db-bench' })], { startedAt: '2026-12-17T03:00:00.000Z', endedAt: '2026-12-17T04:00:00.000Z' });
  const result = await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF);
  expect(result).toMatchObject({ ran: true });
  expect((result as { relabelled: number }).relabelled).toBeGreaterThanOrEqual(2);
  expect((await setsOf(early.id)).map((s) => [s.exerciseId, s.swapId, s.weight])).toEqual([
    ['chest-press', 'barbell-bench-press', 95],
    ['chest-press', 'barbell-bench-press', 135],
    ['db-bench', null, 35],
  ]);
  expect((await setsOf(late.id)).map((s) => [s.swapId, s.weight])).toEqual([['db-bench', 30]]);
  // Once: a second run changes nothing, so a relabelled set is never halved later
  expect(await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF)).toEqual({ ran: false, reason: 'already_done' });
  expect(await weights(early.id)).toEqual([95, 135, 35]);
});

it('marks every changed session as updated, so phones pull it; an unchanged one keeps its updatedAt', async () => {
  const u = await seedUser('Una Updated');
  const changed = await session(u.id, '2026-12-10', [set('db-curl', 30)]);
  const same = await session(u.id, '2026-12-10', [set('leg-press', 100)]);
  await new Promise((r) => setTimeout(r, 10));
  await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF);
  const at = async (id: number) => new Date(((await q(SESSION).findOne({ where: { id }, select: ['updatedAt'] })) as { updatedAt: string }).updatedAt).getTime();
  expect(await at(changed.id)).toBeGreaterThan(new Date(changed.updatedAt).getTime());
  expect(await at(same.id)).toBe(new Date(same.updatedAt).getTime());
});

it('a second run changes nothing, even on a set added since', async () => {
  const u = await seedUser('Sec Secondrun');
  const s = await session(u.id, '2026-12-10', [set('db-fly', 40)]);
  expect(await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF)).toMatchObject({ ran: true });
  expect(await weights(s.id)).toEqual([20]);
  const added = await session(u.id, '2026-12-11', [set('db-fly', 40)]);
  expect(await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF)).toEqual({ ran: false, reason: 'already_done' });
  expect(await weights(s.id)).toEqual([20]);
  expect(await weights(added.id)).toEqual([40]);
});

it('without a cutoff, or before it, nothing runs and no marker is written', async () => {
  const u = await seedUser('Nia Nocutoff');
  const s = await session(u.id, '2026-12-10', [set('db-fly', 40)]);
  expect(await halveTwoDumbbellWeights(getStrapi(), AFTER, null)).toEqual({ ran: false, reason: 'no_cutoff' });
  expect(await halveTwoDumbbellWeights(getStrapi(), new Date('2026-12-20T11:00:00.000Z'), CUTOFF)).toEqual({ ran: false, reason: 'before_cutoff' });
  expect(await marker().get({})).toBeFalsy();
  expect(await weights(s.id)).toEqual([40]);
});

it('a run that fails part way changes nothing, and the rerun halves each set exactly once (QA 3 on #814)', async () => {
  const u = await seedUser('Hal Partial');
  const first = await session(u.id, '2026-12-05', [set('db-bench', 40)]);
  const second = await session(u.id, '2026-12-06', [set('db-curl', 30)]);
  const third = await session(u.id, '2026-12-07', [set('db-fly', 20)]);
  const db = getStrapi().db;
  const real = db.query.bind(db);
  // Throws on this test's own second row: earlier tests' sessions are walked too (lower ids), so a
  // count of updates would land the throw somewhere else (QA 3 on #814).
  let thrown = false;
  let firstWritten = false;
  const spy = jest.spyOn(db, 'query').mockImplementation(((uid: string) => {
    const repo = real(uid as never);
    if (uid !== SESSION) return repo;
    return new Proxy(repo, {
      get(target, key) {
        if (key === 'update') {
          return async (...args: unknown[]) => {
            const where = (args[0] as { where?: { id?: unknown } } | undefined)?.where;
            if (where?.id === second.id) {
              thrown = true;
              throw new Error('connection lost');
            }
            const done = await (target.update as (...a: unknown[]) => Promise<unknown>)(...args);
            if (where?.id === first.id) firstWritten = true;
            return done;
          };
        }
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }) as never);
  try {
    await expect(halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF)).rejects.toThrow('connection lost');
  } finally {
    spy.mockRestore();
  }
  expect(thrown).toBe(true);
  expect(firstWritten).toBe(true);
  // Rolled back: the first session's update is undone, and no marker says it ran.
  expect(await weights(first.id)).toEqual([40]);
  expect(await weights(second.id)).toEqual([30]);
  expect(await marker().get({})).toBeFalsy();

  expect(await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF)).toMatchObject({ ran: true });
  expect(await weights(first.id)).toEqual([20]);
  expect(await weights(second.id)).toEqual([15]);
  expect(await weights(third.id)).toEqual([10]);
  expect(await halveTwoDumbbellWeights(getStrapi(), AFTER, CUTOFF)).toEqual({ ran: false, reason: 'already_done' });
  expect(await weights(first.id)).toEqual([20]);
});

it('runs at boot only: no cron job, so nothing rewrites the marker between these checks', () => {
  expect(cronTasks).not.toHaveProperty('halveTwoDumbbellWeights');
});
