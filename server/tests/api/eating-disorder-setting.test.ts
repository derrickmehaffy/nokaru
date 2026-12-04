/**
 * The profile's `eatingDisorderSafe` (profile.md; food-ideas.md Q2, decided 2026-12-03): a boolean,
 * false until set. Only a write that carries it changes it, so an older app's PUT keeps it; the flag
 * announces it. Never on the Claude connector: the owned profile reader refuses it, and tool code
 * can't name it (lint).
 */
import { ownedReaders, PROFILE_CONNECTOR_FIELDS, PROFILE_NEVER_ON_CONNECTOR } from '../../src/lib/owned';
import { Profile } from '../../src/shared/schemas';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';
import { WRITE_ALL, callTool, issueGrant, okOf, q, seedUser } from '../helpers/mcp';

/** A whole profile as an older app's profileInputOf sends it: a fixed field list without the setting. */
const olderProfile = {
  heightCm: 175,
  birthDate: '1985-04-02',
  formulaBasis: 'average',
  activityLevel: 'light',
  goalWeightKg: 72,
  startWeightKg: 84,
  startDate: '2026-11-20',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: 7000,
  units: 'metric',
  timezone: 'Europe/Lisbon',
  theme: 'dark',
  favoriteRecipes: [],
};

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
});
afterAll(async () => {
  await teardownStrapi();
});

const put = (token: string, body: Record<string, unknown>) => request().put('/api/me/profile').set(as(token)).send(body);
const patch = (token: string, body: Record<string, unknown>) => request().patch('/api/me/profile').set(as(token)).send(body);
const settingOf = async (token: string) => Profile.parse((await request().get('/api/me').set(as(token))).body.profile).eatingDisorderSafe;

describe('the profile field', () => {
  it('false until set; PUT and PATCH store it', async () => {
    const { token } = await createUser({ role: 'Member' });
    expect((await put(token, olderProfile)).body.eatingDisorderSafe).toBe(false);
    expect(await settingOf(token)).toBe(false);
    expect((await patch(token, { eatingDisorderSafe: true })).body.eatingDisorderSafe).toBe(true);
    expect(await settingOf(token)).toBe(true);
    expect((await put(token, { ...olderProfile, eatingDisorderSafe: false })).body.eatingDisorderSafe).toBe(false);
    expect((await put(token, { ...olderProfile, eatingDisorderSafe: true })).body.eatingDisorderSafe).toBe(true);
  });

  it.each([[null], ['true'], [1], [{}]])('%p is 400 on PUT and PATCH, and nothing changes', async (bad) => {
    const { token } = await createUser({ role: 'Member' });
    await put(token, { ...olderProfile, eatingDisorderSafe: true });
    const viaPut = await put(token, { ...olderProfile, eatingDisorderSafe: bad });
    expect(viaPut.status).toBe(400);
    expect(JSON.stringify(viaPut.body.error.details.issues.map((i: { path: unknown }) => i.path))).toContain('eatingDisorderSafe');
    expect((await patch(token, { eatingDisorderSafe: bad })).status).toBe(400);
    expect(await settingOf(token)).toBe(true);
  });

  it('an older app’s PUT, which leaves it out, keeps it on', async () => {
    const { token } = await createUser({ role: 'Member' });
    await put(token, olderProfile);
    await patch(token, { eatingDisorderSafe: true });
    const res = await put(token, { ...olderProfile, stepsTarget: 7500 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ stepsTarget: 7500, eatingDisorderSafe: true });
  });

  it('eatingDisorderSafe: true in app-config', async () => {
    expect((await request().get('/api/app-config')).body.eatingDisorderSafe).toBe(true);
  });
});

describe('never on the connector', () => {
  it('the owned profile reader refuses it, even with every area granted', async () => {
    expect(PROFILE_NEVER_ON_CONNECTOR).toEqual(['eatingDisorderSafe']);
    const u = await seedUser('Never On Connector');
    const reader = ownedReaders(getStrapi())({ userId: u.id, userDocumentId: u.documentId, includeHealthConnect: true, areas: { ...WRITE_ALL, targets: 'read' } });
    await expect(reader.profile(['eatingDisorderSafe'])).rejects.toThrow(/not available/);
    await expect(reader.profile(['timezone', 'eatingDisorderSafe'])).rejects.toThrow(/not available/);
    // Other fields still read as before
    expect(await reader.profile(['timezone'])).toMatchObject({ timezone: 'UTC' });
  });

  it('the reader is an allow-list: an empty list, an unknown field or a never-field is refused for every grant', async () => {
    for (const f of PROFILE_NEVER_ON_CONNECTOR) expect(PROFILE_CONNECTOR_FIELDS).not.toContain(f);
    const u = await seedUser('Allow List');
    const reader = ownedReaders(getStrapi())({ userId: u.id, userDocumentId: u.documentId, includeHealthConnect: true, areas: { ...WRITE_ALL, targets: 'read' } });
    await expect(reader.profile([])).rejects.toThrow(/at least one/);
    for (const f of ['medicationMode', 'mcpSharing', 'favoriteRecipes', 'hiddenRecipes', 'theme', 'documentId', 'user', 'notAField']) {
      await expect(reader.profile([f])).rejects.toThrow(/not available/);
      await expect(reader.profile(['timezone', f])).rejects.toThrow(/not available/);
    }
    // Every allowed field reads with targets
    expect(await reader.profile([...PROFILE_CONNECTOR_FIELDS])).toMatchObject({ timezone: 'UTC', units: 'metric' });
  });

  it('every profile field a tool asks for is on the allow-list (the tools still answer)', async () => {
    const u = await seedUser('Tools Still Work');
    const { raw } = await issueGrant(u, WRITE_ALL);
    for (const [name, args] of [
      ['get_targets', {}],
      ['get_today', {}],
      ['get_days', { from: '2026-12-01', to: '2026-12-02' }],
    ] as const) okOf(await callTool(raw, name, args));
  });

  it('no tool answer carries it', async () => {
    const u = await seedUser('Tool Answers');
    expect((await patch(u.token, { eatingDisorderSafe: true })).status).toBe(200);
    const stored = await q('plugin::end-users.profile').findOne({ where: { user: { id: u.id } }, select: ['eatingDisorderSafe'] });
    expect(stored?.eatingDisorderSafe).toBe(true);
    const { raw } = await issueGrant(u, WRITE_ALL);
    for (const [name, args] of [
      ['get_targets', {}],
      ['get_today', {}],
    ] as const) {
      const out = okOf(await callTool(raw, name, args));
      expect(JSON.stringify(out)).not.toMatch(/eatingDisorder/i);
    }
  });
});
