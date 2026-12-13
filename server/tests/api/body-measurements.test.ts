/**
 * Body measurements (docs/contracts/body-measurements.md). The per-user rules (owner, 409 on
 * clientId, tombstones, keyset pull, export and deletion) run for every type in helpers/fixtures.ts
 * TYPES, which lists body-measurement; this file covers its own fields and rules, one row per date,
 * the `body` connector area and the flag.
 */
import { AREAS, AREA_TABLE, CONSENT_AREAS, HEALTH_AREAS, legacyAreas, planAreaChange, type Areas } from '../../src/lib/mcp-areas';
import { getOwned } from '../../src/lib/owned';
import { BodyMeasurement } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, shareWithApps } from '../helpers/users';

const body = TYPES.find((t) => t.name === 'body-measurement')!;
const PATH = body.path;
const UID = 'api::body-measurement.body-measurement';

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
/** A fresh date for each row, so one-per-date never gets in the way unless a test wants it. */
const nextDate = () => `2026-10-${String(++day).padStart(2, '0')}`;
const create = (data: Record<string, unknown> = {}, user = A) => {
  const localDate = (data.localDate as string | undefined) ?? nextDate();
  return request().post(PATH).set(as(user.token)).send({ data: { ...body.input(), localDate, measuredAt: `${localDate}T08:00:00.000Z`, ...data } });
};
const put = (id: string, data: Record<string, unknown>, user = A) => request().put(`${PATH}/${id}`).set(as(user.token)).send({ data });

describe('fields', () => {
  it('stored, returned as numbers and parsed by the shared schema; never public; unknown keys dropped', async () => {
    const res = await create({ hipsCm: 104.3, extra: 1 });
    expect(res.status).toBe(201);
    expect(BodyMeasurement.parse(res.body.data)).toMatchObject({ waistCm: 96.5, hipsCm: 104.3, armCm: 34.2, armSide: 'left', chestCm: null, thighCm: null });
    expect(res.body.data).not.toHaveProperty('extra');
    expect((await request().get(PATH)).status).toBe(403);
  });

  it('a waist-only row saves', async () => {
    expect((await create({ armCm: null, armSide: null })).status).toBe(201);
  });

  it.each([
    ['below 20 cm', { waistCm: 19.9 }],
    ['above 250 cm', { chestCm: 250.1 }],
    ['two decimals', { waistCm: 96.55 }],
    ['another arm side', { armSide: 'both' }],
    ['no measuredAt', { measuredAt: undefined }],
  ])('%s is 400, nothing stored', async (_n, data) => {
    const before = await getStrapi().db.query(UID).count({});
    expect((await create(data)).status).toBe(400);
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });

  it('a validation message never carries the value', async () => {
    const res = await create({ waistCm: 987.65 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('987');
  });
});

describe('the rules across fields (body-measurements.md §1)', () => {
  it.each([
    ['no site at all', { waistCm: null, armCm: null, armSide: null }, 'body_measurement_empty'],
    ['an arm side without an arm', { armCm: null }, 'body_arm_side_without_arm'],
    ['measuredAt more than a day from the date', { localDate: '2026-09-15', measuredAt: '2026-09-10T08:00:00.000Z' }, 'body_measured_at_out_of_range'],
    ['a date before 2010', { localDate: '2009-12-31', measuredAt: '2009-12-31T08:00:00.000Z' }, 'body_date_out_of_range'],
  ])('create with %s: 400 %s', async (_n, data, code) => {
    const res = await create(data);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe(code);
  });

  it('a PUT is checked on the row as it will be stored: it can’t clear the last site or leave armSide alone', async () => {
    const id = (await create()).body.data.documentId as string;
    const armless = await put(id, { armCm: null });
    expect(armless.status).toBe(400);
    expect(armless.body.error.details.code).toBe('body_arm_side_without_arm');
    const empty = await put(id, { waistCm: null, armCm: null, armSide: null });
    expect(empty.status).toBe(400);
    expect(empty.body.error.details.code).toBe('body_measurement_empty');
    expect((await put(id, { armCm: null, armSide: null })).body.data).toMatchObject({ waistCm: 96.5, armCm: null, armSide: null });
    expect((await put(id, { waistCm: 95.8 })).body.data.waistCm).toBe(95.8);
  });

  it('another user’s row: 404, unchanged', async () => {
    const id = (await create()).body.data.documentId as string;
    const B = await createUser({ role: 'Member' });
    expect((await put(id, { waistCm: 50 }, B)).status).toBe(404);
    expect(Number((await getStrapi().db.query(UID).findOne({ where: { documentId: id } })).waistCm)).toBe(96.5);
  });
});

describe('one live row per owner and date (body-measurements.md §1)', () => {
  it('a second row for a date is 409 already_exists with the row to adopt; a tombstone frees the date; another user is unaffected', async () => {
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

describe('the body area on the connector (body-measurements.md §3)', () => {
  const allBut = (except: string): Areas => Object.fromEntries((Object.keys(AREAS) as Array<keyof typeof AREAS>).filter((a) => a !== except).map((a) => [a, AREAS[a]]));

  it('a grant with every other area at its highest, health areas included, reads no body row; with body it does', async () => {
    const id = (await create()).body.data.documentId as string;
    const user = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: A.documentId }, select: ['id'] })) as { id: number };
    const reader = (areas: Areas) => ({ userId: user.id, areas }) as never;
    await expect(getOwned(getStrapi(), UID, reader(allBut('body')), id, ['waistCm'])).rejects.toThrow();
    expect(await getOwned(getStrapi(), UID, reader({ body: 'read' }), id, ['waistCm'])).toMatchObject({ waistCm: 96.5 });
  });

  it('read only, health-sensitive, not in a legacy grant, not offered at consent or as an app toggle', () => {
    expect(AREAS.body).toBe('read');
    expect(HEALTH_AREAS).toContain('body');
    expect(legacyAreas(true)).not.toHaveProperty('body');
    expect(CONSENT_AREAS.map((a) => a.key)).not.toContain('body');
    expect(AREA_TABLE.map((a) => a.id)).not.toContain('body');
  });

  it('a PATCH can’t raise body: the app has no toggle for it (QA 3; mcp-one-connector.md §3)', async () => {
    const GRANT = 'plugin::end-users-mcp.mcp-grant';
    const made = await createUser({ role: 'Member' });
    await shareWithApps(made.documentId);
    const user = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: made.documentId }, select: ['id'] })) as { id: number };
    // The widest ceiling a consent can set: every area the consent screen offers, at its highest
    const ceiling = Object.fromEntries(CONSENT_AREAS.map((a) => [a.key, a.highest]));
    const areas = Object.fromEntries(CONSENT_AREAS.map((a) => [a.key, 'none']));
    const grant = (await getStrapi().db.query(GRANT).create({
      data: { user: user.id, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', scope: 'nokaru.read', includeHealthConnect: false, areas, ceiling },
    })) as { id: number; documentId: string };
    const patch = (data: Record<string, unknown>) => request().patch(`/api/me/connected-apps/${grant.documentId}`).set(as(made.token)).send({ data });
    const raise = await patch({ areas: { body: 'read' } });
    expect(raise.status).toBe(400);
    expect(raise.body.error.details.code).toBe('invalid_areas');
    // Turning it off is always fine
    expect((await patch({ areas: { body: 'none' } })).status).toBe(200);
    expect((await patch({ areas: { body: 'write' } })).body.error.details.code).toBe('invalid_areas');
    for (const preset of ['read_only', 'read_write_all']) expect((await patch({ preset })).body.areas?.body ?? 'none').toBe('none');
    expect((await getStrapi().db.query(GRANT).findOne({ where: { id: grant.id } })).areas.body ?? 'none').toBe('none');
  });

  it('both presets leave body and foods at none', () => {
    for (const preset of ['read_only', 'read_write_all'] as const) {
      const plan = planAreaChange({ current: { gym: 'read' }, requested: {}, preset });
      expect(plan.ok && plan.next.body).toBe('none');
      expect(plan.ok && plan.next.foods).toBe('none');
    }
  });
});

describe('the flag (body-measurements.md §5)', () => {
  it('bodyMeasurements: true', async () => {
    expect((await request().get('/api/app-config')).body.bodyMeasurements).toBe(true);
  });
});
