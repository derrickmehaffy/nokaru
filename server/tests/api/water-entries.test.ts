/**
 * Water entries (v1.3.0): one drink each, always ml. The per-user rules (owner, 409 on clientId,
 * tombstones, keyset pull, export and deletion) run for every type in helpers/fixtures.ts TYPES,
 * which lists water-entry; this file covers its own fields and the per-day cap.
 */
import { MAX_WATER_ENTRIES_PER_DAY, WaterEntry } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const water = TYPES.find((t) => t.name === 'water-entry')!;
const PATH = water.path;
const WATER = 'api::water-entry.water-entry';

type User = { token: string; documentId: string };
let A: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const create = (data: Record<string, unknown> = {}, user = A) => request().post(PATH).set(as(user.token)).send({ data: { ...water.input(), ...data } });

describe('fields', () => {
  it('stored, returned and parsed by the shared schema; timeZone optional', async () => {
    const res = await create({ amountMl: 330.5, timeZone: 'America/Chicago' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ amountMl: 330.5, source: 'manual', localDate: '2026-11-28', timeZone: 'America/Chicago' });
    expect(WaterEntry.parse(res.body.data)).toMatchObject({ amountMl: 330.5 });
    expect((await create()).body.data.timeZone).toBeNull();
  });

  it.each([
    ['amountMl 0', { amountMl: 0 }],
    ['a negative amount', { amountMl: -5 }],
    ['over 5000 ml', { amountMl: 5000.1 }],
    ['two decimals', { amountMl: 250.25 }],
    ['a string amount', { amountMl: '250' }],
    ['another source', { source: 'health_connect' }],
    ['a bare offset as timeZone', { timeZone: '+05:00' }],
    ['a bad localDate', { localDate: '2026-02-30' }],
  ])('%s is 400, nothing stored', async (_n, data) => {
    const before = await getStrapi().db.query(WATER).count({});
    expect((await create(data)).status).toBe(400);
    expect(await getStrapi().db.query(WATER).count({})).toBe(before);
  });

  it('the edges are accepted: 0.1 ml and 5000 ml', async () => {
    expect((await create({ amountMl: 0.1 })).status).toBe(201);
    expect((await create({ amountMl: 5000 })).status).toBe(201);
  });
});

describe(`at most ${MAX_WATER_ENTRIES_PER_DAY} live entries per owner and localDate`, () => {
  /** Fills a user's live entries on `day` up to `count`, straight through the Document Service. */
  const fill = async (user: User, day: string, count: number) => {
    const live = await getStrapi().db.query(WATER).count({ where: { owner: { documentId: user.documentId }, localDate: day, deletedAt: null } });
    for (let i = live; i < count; i++) {
      await getStrapi()
        .documents(WATER as never)
        .create({ data: { ...water.input(), localDate: day, owner: user.documentId } } as never);
    }
  };

  it('the 101st on a day is 400 too_many_water_entries; another day and another owner are fine; nothing is stored', async () => {
    const user = await createUser({ role: 'Member' });
    const other = await createUser({ role: 'Member' });
    await fill(user, '2026-12-01', MAX_WATER_ENTRIES_PER_DAY);
    const over = await create({ localDate: '2026-12-01' }, user);
    expect(over.status).toBe(400);
    expect(over.body.error).toMatchObject({ name: 'ValidationError', details: { code: 'too_many_water_entries' } });
    expect(await getStrapi().db.query(WATER).count({ where: { owner: { documentId: user.documentId }, localDate: '2026-12-01', deletedAt: null } })).toBe(MAX_WATER_ENTRIES_PER_DAY);
    expect((await create({ localDate: '2026-12-02' }, user)).status).toBe(201);
    expect((await create({ localDate: '2026-12-01' }, other)).status).toBe(201);
  });

  it('a tombstone frees a place; restoring past the cap, or moving an entry into a full day, is refused; edits within the day work', async () => {
    const user = await createUser({ role: 'Member' });
    await fill(user, '2026-12-03', MAX_WATER_ENTRIES_PER_DAY);
    const [first] = (await getStrapi().db.query(WATER).findMany({ where: { owner: { documentId: user.documentId }, localDate: '2026-12-03' }, limit: 1 })) as Array<{ documentId: string }>;
    const put = (id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(user.token)).send({ data });

    expect((await put(first.documentId, { amountMl: 500 })).status).toBe(200);
    expect((await put(first.documentId, { deletedAt: new Date().toISOString() })).status).toBe(200);
    expect((await create({ localDate: '2026-12-03' }, user)).status).toBe(201);
    const restore = await put(first.documentId, { deletedAt: null });
    expect(restore.status).toBe(400);
    expect(restore.body.error.details.code).toBe('too_many_water_entries');

    const elsewhere = (await create({ localDate: '2026-12-04' }, user)).body.data;
    const move = await put(elsewhere.documentId, { localDate: '2026-12-03' });
    expect(move.status).toBe(400);
    expect(move.body.error.details.code).toBe('too_many_water_entries');
  });

  it('concurrent creates at 99 never count past it', async () => {
    const user = await createUser({ role: 'Member' });
    await fill(user, '2026-12-05', MAX_WATER_ENTRIES_PER_DAY - 1);
    const results = await Promise.all(Array.from({ length: 6 }, () => create({ localDate: '2026-12-05', clientId: uuid() }, user)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400]);
    expect(await getStrapi().db.query(WATER).count({ where: { owner: { documentId: user.documentId }, localDate: '2026-12-05', deletedAt: null } })).toBe(MAX_WATER_ENTRIES_PER_DAY);
  });
});
