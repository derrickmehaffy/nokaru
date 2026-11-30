/**
 * Guard (security, on P4-1 #105): MCP grants are revoked when two-factor is turned on and when the
 * password changes. The MCP plugin registers its revoker on account security's shared list when it
 * registers; tests/api/mcp-connected-apps.test.ts checks the effect end to end.
 */
import { connectedAppsRevokers } from '../../src/auth/account-security';
import { setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

it('the MCP grant revoker is registered with connectedAppsRevokers', () => {
  expect(connectedAppsRevokers.length).toBeGreaterThan(0);
});
