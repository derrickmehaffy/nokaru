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
  ])('%s is 400', async (_name, change) => {
    expect((await create(steps.path, { ...steps.input(), ...change })).status).toBe(400);
  });
});
