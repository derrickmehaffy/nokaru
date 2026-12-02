/**
 * Sleep nights (docs/contracts/sleep.md). The per-user rules (owner, 409 on clientId, tombstones,
 * keyset pull, export and deletion) run for every type in helpers/fixtures.ts TYPES, which lists
 * sleep-night; this file covers its own fields and rules, one night per date, and the connector.
 */
import { getOwned } from '../../src/lib/owned';
import { SleepNight } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const sleep = TYPES.find((t) => t.name === 'sleep-night')!;
const PATH = sleep.path;
const UID = 'api::sleep-night.sleep-night';

type User = { token: string; documentId: string };
let A: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

let day = 0;
/** A fresh date for each night, so one-per-date never gets in the way unless a test wants it. */
const nextDate = () => `2026-10-${String(++day).padStart(2, '0')}`;
const create = (data: Record<string, unknown> = {}, user = A) => {
  const localDate = (data.localDate as string | undefined) ?? nextDate();
  return request().post(PATH).set(as(user.token)).send({ data: { ...sleep.input(), localDate, sleepStart: `${localDate}T03:00:00.000Z`, ...data } });
};
const put = (id: string, data: Record<string, unknown>, user = A) => request().put(`${PATH}/${id}`).set(as(user.token)).send({ data });

describe('fields', () => {
  it('stored, returned and parsed by the shared schema; never public; unknown keys dropped', async () => {
    const res = await create({ extra: 1 });
    expect(res.status).toBe(201);
    expect(SleepNight.parse(res.body.data)).toMatchObject({ minutesAsleep: 410, minutesInBed: 455, staged: true, source: 'health_connect', timeZone: 'America/New_York' });
    expect(res.body.data).not.toHaveProperty('extra');
    expect((await request().get(PATH)).status).toBe(403);
  });

  it('an unstaged night with only the span saves', async () => {
    expect((await create({ staged: false, minutesInBed: null, sleepStart: null })).status).toBe(201);
  });

  it.each([
    ['over a day asleep', { minutesAsleep: 1_441 }],
    ['another source', { source: 'manual' }],
    ['not an IANA zone', { timeZone: 'nowhere;' }],
    ['no staged flag', { staged: undefined }],
  ])('%s is 400, nothing stored', async (_n, data) => {
    const before = await getStrapi().db.query(UID).count({});
    expect((await create(data)).status).toBe(400);
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });
});

describe('the rules across fields (sleep.md §1)', () => {
  it.each([
    ['in bed below asleep', { minutesInBed: 300 }, 'sleep_in_bed_below_asleep'],
    ['a start more than a day from the date', { localDate: '2026-09-15', sleepStart: '2026-09-10T23:00:00.000Z' }, 'sleep_start_out_of_range'],
    ['a date before 2010', { localDate: '2009-12-31', sleepStart: '2009-12-30T23:00:00.000Z' }, 'sleep_date_out_of_range'],
  ])('create with %s: 400 %s', async (_n, data, code) => {
    const res = await create(data);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe(code);
  });

  it('a PUT is checked on the row as it will be stored; values may go down', async () => {
    const id = (await create()).body.data.documentId as string;
    const bad = await put(id, { minutesInBed: 400 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.code).toBe('sleep_in_bed_below_asleep');
    expect((await put(id, { minutesAsleep: 380, minutesInBed: 400 })).body.data).toMatchObject({ minutesAsleep: 380, minutesInBed: 400 });
    expect((await put(id, { minutesAsleep: 200 })).body.data.minutesAsleep).toBe(200);
  });

  it('another user’s night: 404, unchanged', async () => {
    const id = (await create()).body.data.documentId as string;
    const B = await createUser({ role: 'Member' });
    expect((await put(id, { minutesAsleep: 1 }, B)).status).toBe(404);
    expect((await getStrapi().db.query(UID).findOne({ where: { documentId: id } })).minutesAsleep).toBe(410);
  });
});

describe('one live night per owner and date (sleep.md §1)', () => {
  it('a second night for a date is 409 already_exists with the row to adopt; a tombstone frees the date; another user is unaffected', async () => {
    const localDate = nextDate();
    const first = (await create({ localDate })).body.data;
    const again = await create({ localDate, clientId: uuid() });
    expect(again.status).toBe(409);
    expect(again.body.error.details).toMatchObject({ code: 'already_exists', field: 'localDate', documentId: first.documentId, clientId: first.clientId });
    const B = await createUser({ role: 'Member' });
    expect((await create({ localDate }, B)).status).toBe(201);
    expect((await put(first.documentId, { deletedAt: new Date().toISOString() })).status).toBe(200);
    expect((await create({ localDate })).status).toBe(201);
  });
});

describe('Health Connect data on the connector (sleep.md §2)', () => {
  it('without the health_connect area no read sees a night; with it, it does', async () => {
    const id = (await create()).body.data.documentId as string;
    const user = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: A.documentId }, select: ['id'] })) as { id: number };
    const reader = (areas: Record<string, string>) => ({ userId: user.id, areas });
    const fields = ['minutesAsleep'];
    await expect(getOwned(getStrapi(), UID, reader({ checkins: 'read', gym: 'read' }) as never, id, fields)).rejects.toThrow();
    expect(await getOwned(getStrapi(), UID, reader({ health_connect: 'read' }) as never, id, fields)).toMatchObject({ minutesAsleep: 410 });
  });
});
