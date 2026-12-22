/**
 * Maintenance mode through the API (docs/contracts/maintenance.md, #958): the profile's goal fields
 * (maintain needs a centre, the server mirrors goalWeightKg, maintainSince server-set and cleared,
 * left out keeps), the centre's bounds (Security on #1048), and the connector's reads (get_targets,
 * get_weights' band). Synthetic figures.
 */
import { randomUUID } from 'node:crypto';

import { localDateOf } from '../../src/shared/dates';
import { callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const me = async (u: McpUser) => (await request().get('/api/me').set(as(u.token))).body.profile as Record<string, unknown>;
const patch = (u: McpUser, body: Record<string, unknown>) => request().patch('/api/me/profile').set(as(u.token)).send(body);

describe('the profile fields (§1)', () => {
  it('absent reads as lose: goal, centre and since are null on a new profile', async () => {
    const u = await seedUser('Lou Lose');
    expect(await me(u)).toMatchObject({ goal: null, maintainWeightKg: null, maintainSince: null });
  });

  it('switching to maintain needs a centre; the server stamps maintainSince and mirrors goalWeightKg', async () => {
    const u = await seedUser('Mae Maintain', 'Pacific/Auckland');
    const refused = await patch(u, { goal: 'maintain' });
    expect([refused.status, refused.body.error?.details?.code]).toEqual([400, 'maintain_needs_weight']);
    const ok = await patch(u, { goal: 'maintain', maintainWeightKg: 58.4 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ goal: 'maintain', maintainWeightKg: 58.4, goalWeightKg: 58.4, maintainSince: localDateOf(new Date(), 'Pacific/Auckland') });
  });

  it('in maintain, a PATCH of only the centre moves goalWeightKg too (QA 3 on #1048); a sent goalWeightKg is overridden', async () => {
    const u = await seedUser('Mia Mirror');
    await patch(u, { goal: 'maintain', maintainWeightKg: 58 });
    expect((await patch(u, { maintainWeightKg: 59.2 })).body).toMatchObject({ maintainWeightKg: 59.2, goalWeightKg: 59.2 });
    expect((await patch(u, { goalWeightKg: 55 })).body.goalWeightKg).toBe(59.2);
  });

  it('switching back to lose clears maintainSince and keeps the centre; maintainSince isn’t writable', async () => {
    const u = await seedUser('Ben Back');
    await patch(u, { goal: 'maintain', maintainWeightKg: 58 });
    const back = await patch(u, { goal: 'lose' });
    expect(back.body).toMatchObject({ goal: 'lose', maintainWeightKg: 58, maintainSince: null });
    expect((await patch(u, { maintainSince: '2026-01-01' })).status).toBe(400);
  });

  it('the centre takes goalWeightKg’s bounds (Security on #1048)', async () => {
    const u = await seedUser('Bea Bounds');
    for (const bad of [20, 400, -1, 'sixty']) expect([bad, (await patch(u, { goal: 'maintain', maintainWeightKg: bad })).status]).toEqual([bad, 400]);
    for (const good of [20.1, 399.9]) expect([good, (await patch(u, { goal: 'maintain', maintainWeightKg: good })).status]).toEqual([good, 200]);
  });

  it('a PUT that leaves the goal fields out keeps them (an older app)', async () => {
    const u = await seedUser('Old Putter');
    await patch(u, { goal: 'maintain', maintainWeightKg: 58 });
    const profile = await me(u);
    const keep = ['heightCm', 'birthDate', 'formulaBasis', 'activityLevel', 'goalWeightKg', 'startWeightKg', 'startDate', 'units', 'timezone', 'theme', 'favoriteRecipes'];
    const put = await request()
      .put('/api/me/profile')
      .set(as(u.token))
      .send(Object.fromEntries(keep.map((k) => [k, profile[k]])));
    expect(put.status).toBe(200);
    expect(await me(u)).toMatchObject({ goal: 'maintain', maintainWeightKg: 58 });
  });
});

describe('the connector (§4)', () => {
  it('get_targets answers the goal; maintain drops the deficit; get_weights shows the band', async () => {
    const u = await seedUser('Con Connector');
    const g = await issueGrant(u, { targets: 'read', weights: 'read' });
    const before = okOf(await callTool(g.raw, 'get_targets', {})) as { targets: { calories: number; goal: string; maintainBandKg: number | null } };
    expect(before.targets).toMatchObject({ goal: 'lose', maintainWeightKg: null, maintainBandKg: null });
    await patch(u, { goal: 'maintain', maintainWeightKg: 58 });
    const after = okOf(await callTool(g.raw, 'get_targets', {})) as { targets: { calories: number; goal: string; maintainWeightKg: number; maintainBandKg: number } };
    expect(after.targets).toMatchObject({ goal: 'maintain', maintainWeightKg: 58, maintainBandKg: 1.5 });
    expect(after.targets.calories).toBeGreaterThan(before.targets.calories);
    const today = localDateOf(new Date(), 'UTC');
    await q('api::weight-entry.weight-entry').create({ data: { owner: u.id, clientId: randomUUID(), localDate: today, measuredAt: new Date(), weightKg: 58.3, source: 'manual' } });
    const w = okOf(await callTool(g.raw, 'get_weights', { from: today, to: today })) as { steadyBand?: { lowKg: number; highKg: number } };
    expect(w.steadyBand).toEqual({ lowKg: 56.5, highKg: 59.5 });
  });
});
