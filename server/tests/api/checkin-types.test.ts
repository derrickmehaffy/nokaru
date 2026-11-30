import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TYPES } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';

const checkIn = TYPES.find((t) => t.name === 'check-in')!;
const steps = TYPES.find((t) => t.name === 'daily-step')!;
let token: string;

beforeAll(async () => {
  await setupStrapi();
  token = (await createUser({ role: 'Member' })).token;
});

afterAll(async () => {
  await teardownStrapi();
});

const create = (path: string, data: Record<string, unknown>) => request().post(path).set(as(token)).send({ data });

describe('check-ins (S-CI2)', () => {
  it('stores and returns every field', async () => {
    const input = checkIn.input();
    const res = await create(checkIn.path, input);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject(input);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a weekOf that is not a Monday', { weekOf: '2027-01-05' }, 'weekOf'],
    ['an unknown if-then event type', { ifThenEvents: [{ type: 'explode', week: 1 }] }, 'ifThenEvents'],
    ['more than 50 events', { ifThenEvents: Array.from({ length: 51 }, () => ({ type: 'checkIn', week: 1 })) }, 'ifThenEvents'],
    ['an event without its week', { ifThenEvents: [{ type: 'checkIn' }] }, 'ifThenEvents'],
    ['an unknown adjustment response', { adjustmentResponse: 'maybe' }, 'adjustmentResponse'],
    ['stats over 4,000 characters', { stats: { blob: 'x'.repeat(4001) } }, 'stats'],
    ['weekNo 0', { weekNo: 0 }, 'weekNo'],
  ])('%s is 400', async (_name, change, field) => {
    const res = await create(checkIn.path, { ...checkIn.input(), ...change });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details.issues)).toContain(field);
  });

  it('a minimal check-in gets the defaults', async () => {
    const res = await create(checkIn.path, { clientId: checkIn.input().clientId, weekOf: '2027-01-11', weekNo: 5 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ stats: {}, safety: [], ifThenEvents: [] });
  });
});

describe('daily-steps', () => {
  it('stores a day; the same clientId again is idempotent (409 conflict mapping, as for every per-user type)', async () => {
    const input = steps.input();
    expect((await create(steps.path, input)).status).toBe(201);
    expect([200, 409]).toContain((await create(steps.path, input)).status);
  });

  it.each<[string, Record<string, unknown>]>([
    ['negative steps', { steps: -1 }],
    ['over 100,000', { steps: 100_001 }],
    ['an unknown source', { source: 'fitbit' }],
    ['a fractional count', { steps: 10.5 }],
    ['an unknown timeZone', { timeZone: 'Mars/Olympus_Mons' }],
    ['a bare offset as timeZone', { timeZone: '+05:00' }],
    ['a timeZone over 64 characters', { timeZone: `America/${'A'.repeat(60)}` }],
    ['a non-string timeZone', { timeZone: 360 }],
  ])('%s is 400', async (_name, change) => {
    expect((await create(steps.path, { ...steps.input(), ...change })).status).toBe(400);
  });

  it('timeZone is optional: left out it reads back null', async () => {
    const res = await create(steps.path, steps.input());
    expect(res.status).toBe(201);
    expect(res.body.data.timeZone ?? null).toBeNull();
  });

  it.each(['America/Chicago', 'UTC', 'Etc/GMT+5', 'America/Argentina/Buenos_Aires', 'America/Port-au-Prince'])(
    'stores the IANA zone %s as sent',
    async (timeZone) => {
      const res = await create(steps.path, { ...steps.input(), timeZone });
      expect(res.status).toBe(201);
      expect(res.body.data.timeZone).toBe(timeZone);
    },
  );

  it('an update can set and clear timeZone', async () => {
    const made = await create(steps.path, steps.input());
    const put = (timeZone: string | null) =>
      request().put(`${steps.path}/${made.body.data.documentId}`).set(as(token)).send({ data: { timeZone } });
    const set = await put('Europe/Paris');
    expect(set.status).toBe(200);
    expect(set.body.data.timeZone).toBe('Europe/Paris');
    const cleared = await put(null);
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.timeZone).toBeNull();
  });
});
