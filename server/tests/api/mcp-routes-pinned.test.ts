/**
 * The connector's routes, pinned. The global two-factor middleware leaves everything under
 * /api/end-users-mcp/ to the plugin's own checks (src/middlewares/two-factor-required.ts), so a new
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
  'POST /api/end-users-mcp/mcp': 'MCP access token only (bearer gate), never a session',
  'GET /api/end-users-mcp/mcp': '405, no data',
  'DELETE /api/end-users-mcp/mcp': '405, no data',
  'GET /api/end-users-mcp/authorize': 'currentUser: passedSecondFactor checked',
  'POST /api/end-users-mcp/authorize/sign-in': 'password through end-users; a 2FA user goes to the code step',
  'GET /api/end-users-mcp/authorize/two-factor': 'the code page; no session',
  'POST /api/end-users-mcp/authorize/two-factor': "end-users' own verify endpoint, with the challenge cookie",
  'POST /api/end-users-mcp/authorize/consent': 'currentUser: passedSecondFactor checked; CSRF',
  'POST /api/end-users-mcp/token': 'OAuth code or refresh token, no session',
  'POST /api/end-users-mcp/register': 'DCR, no session',
  'POST /api/end-users-mcp/revoke': 'OAuth token revocation, no session',
};

it('the routes under /api/end-users-mcp/ are exactly the pinned ones', () => {
  const layers = (getStrapi().server as unknown as { listRoutes(): Array<{ path: string; methods: string[] }> }).listRoutes();
  const found = new Set<string>();
  for (const layer of layers) {
    if (!layer.path.toLowerCase().startsWith('/api/end-users-mcp')) continue;
    for (const method of layer.methods) if (method !== 'HEAD') found.add(`${method} ${layer.path}`);
  }
  expect([...found].sort()).toEqual(Object.keys(PINNED).sort());
});
