/**
 * The profile's `targetsVersion` (targets-v2.md §2, §4–§7): the literals 1 or 2, or null (= 1).
 * Only a write that carries it changes it, so an older app's PUT never puts the user back on
 * version 1; the connector's targets follow it; the flag announces it.
 */
import { Profile } from '../../src/shared/schemas';
import { computeTargets } from '../../src/shared/targets';
import { callTool, issueGrant, okOf, seedUser, WRITE_ALL } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

/** A whole profile as 1.6's profileInputOf sends it: a fixed field list without targetsVersion. */
const v16Profile = {
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 50,
  startWeightKg: 68,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: 8000,
  units: 'imperial',
  timezone: 'America/Chicago',
  theme: 'dark',
  favoriteRecipes: [],
};

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const put = (token: string, body: Record<string, unknown>) => request().put('/api/me/profile').set(as(token)).send(body);
const patch = (token: string, body: Record<string, unknown>) => request().patch('/api/me/profile').set(as(token)).send(body);
const versionOf = async (token: string) => Profile.parse((await request().get('/api/me').set(as(token))).body.profile).targetsVersion;

describe('stored and returned', () => {
  it('null until set; a PUT with 2 stores it and answers it', async () => {
    const { token } = await createUser({ role: 'Member' });
    const first = await put(token, v16Profile);
    expect(first.status).toBe(200);
    expect(first.body.targetsVersion).toBeNull();
    const res = await put(token, { ...v16Profile, targetsVersion: 2 });
    expect(res.status).toBe(200);
    expect(res.body.targetsVersion).toBe(2);
    expect(await versionOf(token)).toBe(2);
  });

  it('PATCH sets it and clears it', async () => {
    const { token } = await createUser({ role: 'Member' });
    await put(token, v16Profile);
    expect((await patch(token, { targetsVersion: 2 })).body.targetsVersion).toBe(2);
    expect((await patch(token, { targetsVersion: 1 })).body.targetsVersion).toBe(1);
    expect((await patch(token, { targetsVersion: null })).body.targetsVersion).toBeNull();
  });

  it.each([[3], [0], [1.5], ['2'], [true], [-1]])('%p is 400 on PUT and PATCH, and nothing changes', async (bad) => {
    const { token } = await createUser({ role: 'Member' });
    await put(token, { ...v16Profile, targetsVersion: 2 });
    const viaPut = await put(token, { ...v16Profile, targetsVersion: bad });
    expect(viaPut.status).toBe(400);
    expect(JSON.stringify(viaPut.body.error.details.issues.map((i: { path: unknown }) => i.path))).toContain('targetsVersion');
    expect((await patch(token, { targetsVersion: bad })).status).toBe(400);
    expect(await versionOf(token)).toBe(2);
  });
});

describe('omit keeps (an older app, or a device that fetched the profile earlier)', () => {
  it('a PUT shaped like 1.6’s profileInputOf, after 2, still answers 2', async () => {
    const { token } = await createUser({ role: 'Member' });
    await put(token, { ...v16Profile, targetsVersion: 2 });
    const res = await put(token, { ...v16Profile, stepsTarget: 9000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ stepsTarget: 9000, targetsVersion: 2 });
  });

  it('a PUT that sends null clears it', async () => {
    const { token } = await createUser({ role: 'Member' });
    await put(token, { ...v16Profile, targetsVersion: 2 });
    expect((await put(token, { ...v16Profile, targetsVersion: null })).body.targetsVersion).toBeNull();
  });
});

describe('the connector’s targets follow the stored version', () => {
  const targetsOf = async (raw: string) => okOf(await callTool(raw, 'get_targets', {})).targets as { calories: number; proteinG: number };
  // seedUser's fictional profile (tests/helpers/mcp.ts); the connector computes at today's date
  const seeded = { formulaBasis: 'male', birthDate: '1990-01-01', heightCm: 170, weightKg: 60, activityLevel: 'sedentary', goalWeightKg: 50 } as const;

  it('version 1, then version 2; an override still wins', async () => {
    const u = await seedUser('Targets reader');
    const { raw } = await issueGrant(u, WRITE_ALL, 'nokaru.read');
    const v1 = computeTargets(seeded);
    const v2 = computeTargets({ ...seeded, targetsVersion: 2 });
    expect(v2.calories).not.toBe(v1.calories);
    expect(await targetsOf(raw)).toMatchObject({ calories: v1.calories, proteinG: v1.proteinG });

    expect((await patch(u.token, { targetsVersion: 2 })).status).toBe(200);
    expect(await targetsOf(raw)).toMatchObject({ calories: v2.calories, proteinG: v2.proteinG });

    expect((await patch(u.token, { calorieTarget: 2400, proteinTargetG: 120 })).status).toBe(200);
    expect(await targetsOf(raw)).toMatchObject({ calories: 2400, proteinG: 120 });
  });

  it('never returns the version, the formula basis or the birth date', async () => {
    const u = await seedUser('Targets private');
    await patch(u.token, { targetsVersion: 2 });
    const { raw } = await issueGrant(u, WRITE_ALL, 'nokaru.read');
    expect(JSON.stringify(okOf(await callTool(raw, 'get_targets', {})))).not.toMatch(/targetsVersion|formulaBasis|birthDate/);
  });
});

it('targetsVersion: true in app-config', async () => {
  expect((await request().get('/api/app-config')).body.targetsVersion).toBe(true);
});
