/**
 * The connector's `get_weights` trend picks the day's weigh-in as the app does (weight-trend.md A2,
 * QA 3 on #537): a manual entry beats a Health Connect import, then the earliest of the day.
 */
import { uuid } from '../helpers/fixtures';
import { WRITE_ALL, callTool, issueGrant, okOf, q, seedUser } from '../helpers/mcp';
import { setupStrapi, teardownStrapi } from '../helpers/strapi';

const WEIGHT = 'api::weight-entry.weight-entry';
const GRANT = 'plugin::end-users-mcp.mcp-grant';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const add = (owner: number, localDate: string, hour: number, weightKg: number, source: string) =>
  q(WEIGHT).create({ data: { owner, clientId: uuid(), localDate, measuredAt: new Date(`${localDate}T${String(hour).padStart(2, '0')}:00:00Z`), weightKg, source } });

const trendOf = async (u: Awaited<ReturnType<typeof seedUser>>) => {
  const g = await issueGrant(u, { ...WRITE_ALL, health_connect: 'read' }, 'nokaru.read');
  await q(GRANT).update({ where: { id: g.grantId }, data: { includeHealthConnect: true } });
  return okOf(await callTool(g.raw, 'get_weights', { from: '2026-11-02', to: '2026-11-04' })).trend as Array<{ date: string; trendKg: number }>;
};

it('a manual weigh-in beats an earlier Health Connect import on the same day', async () => {
  const u = await seedUser('Trend pick');
  await add(u.id, '2026-11-02', 6, 90, 'health_connect');
  await add(u.id, '2026-11-02', 20, 80, 'manual');
  expect((await trendOf(u))[0]).toEqual({ date: '2026-11-02', trendKg: 80 });
});

it('between two of a kind, the earliest of the day wins', async () => {
  const u = await seedUser('Trend earliest');
  await add(u.id, '2026-11-03', 21, 82, 'manual');
  await add(u.id, '2026-11-03', 7, 81, 'manual');
  expect((await trendOf(u))[0]).toEqual({ date: '2026-11-03', trendKg: 81 });
});
