/**
 * SEC-064: the owner locks hold across instances. With the in-process queue turned off (as a second
 * instance would see it), only Postgres's advisory locks serialize the writers, so on server-postgres
 * these races prove them; on SQLite (one connection) they pass by construction. The pg_locks checks
 * run on Postgres only.
 */
import { setInProcessLocks, sharedLockInTransaction, withSharedLock } from '../../src/lib/owner-lock';
import { MAX_ACTIVITY_SESSIONS_PER_DAY } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const activity = TYPES.find((t) => t.name === 'activity-session')!;
const ACTIVITY = 'api::activity-session.activity-session';
const postgres = () => String((getStrapi().db as unknown as { dialect: { client: string } }).dialect.client) === 'postgres';
const onPostgres = (name: string, fn: () => Promise<void>) => it(name, async () => {
  if (!postgres()) return;
  await fn();
});

/** Advisory locks held right now (any session), from a connection outside the lock. */
const advisoryHeld = async (): Promise<number> => {
  const res = (await getStrapi().db.connection.raw("select count(*)::int as n from pg_locks where locktype = 'advisory' and granted")) as { rows: Array<{ n: number }> };
  return res.rows[0].n;
};

beforeAll(async () => {
  await setupStrapi();
  setInProcessLocks(false);
});
afterAll(async () => {
  setInProcessLocks(true);
  await teardownStrapi();
});

const create = (token: string, data: Record<string, unknown>) => request().post(activity.path).set(as(token)).send({ data: { ...activity.input(), ...data } });

it(`the daily cap, with only the database lock: concurrent creates at ${MAX_ACTIVITY_SESSIONS_PER_DAY - 1} store exactly one more`, async () => {
  const user = await createUser({ role: 'Member' });
  const day = { localDate: '2026-11-25', startedAt: '2026-11-25T14:00:00.000Z', endedAt: '2026-11-25T14:40:00.000Z', pauses: [] };
  for (let i = 0; i < MAX_ACTIVITY_SESSIONS_PER_DAY - 1; i++) {
    await getStrapi()
      .documents(ACTIVITY as never)
      .create({ data: { ...activity.input(), ...day, owner: user.documentId } } as never);
  }
  const results = await Promise.all(Array.from({ length: 8 }, () => create(user.token, { ...day, clientId: uuid() })));
  expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400, 400, 400]);
  expect(await getStrapi().db.query(ACTIVITY).count({ where: { owner: { documentId: user.documentId }, localDate: '2026-11-25', deletedAt: null } })).toBe(MAX_ACTIVITY_SESSIONS_PER_DAY);
});

it('one live row per key, with only the database lock: concurrent creates of one hcRecordId store one', async () => {
  const user = await createUser({ role: 'Member' });
  const hcRecordId = `hc-${uuid()}`;
  const results = await Promise.all(Array.from({ length: 8 }, () => create(user.token, { source: 'health_connect', hcRecordId, clientId: uuid() })));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  expect(await getStrapi().db.query(ACTIVITY).count({ where: { hcRecordId, deletedAt: null } })).toBe(1);
});

it('one gym default per owner, with only the database lock', async () => {
  const user = await createUser({ role: 'Member' });
  const gym = TYPES.find((t) => t.name === 'gym')!;
  const results = await Promise.all(Array.from({ length: 6 }, () => request().post(gym.path).set(as(user.token)).send({ data: { ...gym.input(), isDefault: true } })));
  expect(results.every((r) => r.status === 201)).toBe(true);
  expect(await getStrapi().db.query('api::gym.gym').count({ where: { owner: { documentId: user.documentId }, isDefault: true, deletedAt: null } })).toBe(1);
});

onPostgres('Postgres: sharedLockInTransaction holds an advisory lock until the transaction ends', async () => {
  const before = await advisoryHeld();
  let during = -1;
  await getStrapi().db.transaction(async ({ trx }: { trx: never }) => {
    await sharedLockInTransaction(getStrapi(), trx, `test:${uuid()}`);
    during = await advisoryHeld();
  });
  expect(during).toBe(before + 1);
  expect(await advisoryHeld()).toBe(before);
});

onPostgres('Postgres: withSharedLock holds one across its body, frees it after, even when the body throws', async () => {
  const before = await advisoryHeld();
  let during = -1;
  await withSharedLock(getStrapi(), `test:${uuid()}`, async () => {
    during = await advisoryHeld();
  });
  expect(during).toBe(before + 1);
  expect(await advisoryHeld()).toBe(before);
  await expect(withSharedLock(getStrapi(), `test:${uuid()}`, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  expect(await advisoryHeld()).toBe(before);
});

onPostgres('Postgres: two holders of one key run one after the other, never together', async () => {
  const key = `test:${uuid()}`;
  const order: string[] = [];
  const hold = (name: string) =>
    withSharedLock(getStrapi(), key, async () => {
      order.push(`${name}:in`);
      await new Promise((resolve) => setTimeout(resolve, 150));
      order.push(`${name}:out`);
    });
  await Promise.all([hold('a'), hold('b')]);
  expect([order.slice(0, 2), order.slice(2)].every(([i, o]) => i.split(':')[0] === o.split(':')[0])).toBe(true);
});
