/**
 * The connector's routes, pinned. The global two-factor middleware leaves everything under
 * /api/fitness/ to the plugin's own checks (src/middlewares/two-factor-required.ts), so a new
 * route there must not slip in unreviewed: adding one fails this test until it's listed here, with
 * the check that covers it.
 */
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/** Method and path → what guards it. */
const PINNED: Record<string, string> = {
  'POST /api/fitness/mcp': 'MCP access token only (bearer gate), never a session',
  'GET /api/fitness/mcp': '405, no data',
  'DELETE /api/fitness/mcp': '405, no data',
  'POST /api/fitness/gym/mcp': 'the gym connector (mcp-live-gym.md §7): only an access token issued for its own resource (bearer gate), never a session',
  'GET /api/fitness/gym/mcp': '405, no data',
  'DELETE /api/fitness/gym/mcp': '405, no data',
  'GET /api/fitness/authorize': 'currentUser: passedSecondFactor checked',
  'POST /api/fitness/authorize/sign-in': 'password through end-users; a 2FA user goes to the code step',
  'GET /api/fitness/authorize/two-factor': 'the code page; no session',
  'POST /api/fitness/authorize/two-factor': "end-users' own verify endpoint, with the challenge cookie",
  'POST /api/fitness/authorize/consent': 'currentUser: passedSecondFactor checked; CSRF',
  'POST /api/fitness/token': 'OAuth code or refresh token, no session',
  'POST /api/fitness/register': 'DCR, no session',
  'POST /api/fitness/revoke': 'OAuth token revocation, no session',
};

it('the routes under /api/fitness/ are exactly the pinned ones', () => {
  const layers = (getStrapi().server as unknown as { listRoutes(): Array<{ path: string; methods: string[] }> }).listRoutes();
  const found = new Set<string>();
  for (const layer of layers) {
    if (!layer.path.toLowerCase().startsWith('/api/fitness')) continue;
    for (const method of layer.methods) if (method !== 'HEAD') found.add(`${method} ${layer.path}`);
  }
  expect([...found].sort()).toEqual(Object.keys(PINNED).sort());
});

it('the old /api/end-users-mcp/ path is gone entirely (moved to /api/fitness/, no back-compat)', async () => {
  const layers = (getStrapi().server as unknown as { listRoutes(): Array<{ path: string }> }).listRoutes();
  expect(layers.filter((l) => l.path.toLowerCase().startsWith('/api/end-users-mcp'))).toEqual([]);
});
