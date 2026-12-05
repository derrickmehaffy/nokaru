import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

type User = { token: string; documentId: string };
let A: User;
let B: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});

afterAll(async () => {
  await teardownStrapi();
});

const input = (name: string) => TYPES.find((t) => t.name === name)!.input();
let n = 0;
const day = (base: string, plus: number) => new Date(Date.parse(`${base}T00:00:00Z`) + plus * 86_400_000).toISOString().slice(0, 10);
/** A date no other test uses, inside the record-date window around the pinned test today. */
const freshDate = () => day('2027-02-01', n++);
/** A Monday no other test uses (2027-03-01 is a Monday), clear of freshKey's. */
const freshMonday = () => day('2027-03-01', 7 * n++);

/** [type, path, the key field, a fresh key, the create input for that key] */
const CASES: Array<[string, string, string, () => string, (key: string) => Record<string, unknown>]> = [
  ['day-off', '/api/day-offs', 'localDate', freshDate, (localDate) => ({ ...input('day-off'), localDate })],
  [
    'weight-entry',
    '/api/weight-entries',
    'externalId',
    () => `hc-${uuid()}`,
    (externalId) => ({ ...input('weight-entry'), source: 'health_connect', externalId }),
  ],
  ['check-in', '/api/check-ins', 'weekOf', freshMonday, (weekOf) => ({ ...input('check-in'), weekOf })],
  [
    'activity-session',
    '/api/activity-sessions',
    'hcRecordId',
    () => `hc-${uuid()}`,
    (hcRecordId) => ({ ...input('activity-session'), source: 'health_connect', hcRecordId, hcOrigin: 'com.huami.watch.hmwatchmanager' }),
  ],
];

const conflict = (res: { status: number; body: { error?: { details?: Record<string, unknown> } } }, field: string, existing: { documentId: string; clientId: string }) => {
  expect(res.status).toBe(409);
  expect(res.body.error?.details).toEqual({ code: 'already_exists', field, documentId: existing.documentId, clientId: existing.clientId });
};

describe.each(CASES)('%s: one live row per owner and %s', (type, path, field, fresh, body) => {
  const create = (u: User, data: Record<string, unknown>) => request().post(path).set(as(u.token)).send({ data });

  it('a second create with the same key is 409 with the existing row, and nothing is stored', async () => {
    const key = fresh();
    const first = await create(A, body(key));
    expect(first.status).toBe(201);
    const uidTable = { 'day-off': 'api::day-off.day-off', 'weight-entry': 'api::weight-entry.weight-entry', 'check-in': 'api::check-in.check-in', 'activity-session': 'api::activity-session.activity-session' }[type]!;
    const before = await getStrapi().db.query(uidTable).count({ where: { [field]: key } });
    conflict(await create(A, body(key)), field, first.body.data);
    expect(await getStrapi().db.query(uidTable).count({ where: { [field]: key } })).toBe(before);
  });

  it('is per user: another user can use the same key', async () => {
    const key = fresh();
    expect((await create(A, body(key))).status).toBe(201);
    expect((await create(B, body(key))).status).toBe(201);
  });

  it('after a tombstone the key is free again', async () => {
    const key = fresh();
    const first = await create(A, body(key));
    await request().put(`${path}/${first.body.data.documentId}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect((await create(A, body(key))).status).toBe(201);
  });

  it('a tombstoned row can’t be brought back while another live row has its key', async () => {
    const key = fresh();
    const first = await create(A, body(key));
    await request().put(`${path}/${first.body.data.documentId}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    const second = await create(A, body(key));
    conflict(
      await request().put(`${path}/${first.body.data.documentId}`).set(as(A.token)).send({ data: { deletedAt: null } }),
      field,
      second.body.data,
    );
  });

  it('an update can’t move a row onto a live key, but resending its own key is fine', async () => {
    const [k1, k2] = [fresh(), fresh()];
    const one = await create(A, body(k1));
    const two = await create(A, body(k2));
    conflict(await request().put(`${path}/${two.body.data.documentId}`).set(as(A.token)).send({ data: { [field]: k1 } }), field, one.body.data);
    const same = await request().put(`${path}/${two.body.data.documentId}`).set(as(A.token)).send({ data: { [field]: k2, deletedAt: null } });
    expect(same.status).toBe(200);
  });

  it('concurrent creates with the same key: exactly one is stored', async () => {
    const key = fresh();
    const results = await Promise.all(Array.from({ length: 6 }, () => create(A, body(key))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
  });
});

it('a weight entry with no externalId is never checked (manual entries can repeat)', async () => {
  const data = () => ({ ...input('weight-entry'), localDate: freshDate() });
  const d = data();
  expect((await request().post('/api/weight-entries').set(as(A.token)).send({ data: d })).status).toBe(201);
  expect((await request().post('/api/weight-entries').set(as(A.token)).send({ data: { ...d, clientId: uuid() } })).status).toBe(201);
});
