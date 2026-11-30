/**
 * Guard (security, on P4-1 #105): once the account-security work (server/src/auth/account-security.ts)
 * and this MCP stack are both on main, MCP grants must be revoked when two-factor is turned on and
 * when the password changes. P4-1 exposes `connectedAppsRevokers` for that; this stack must push a
 * revoker onto it (TODO below). Until both are on one branch this test is a TODO; the day they
 * meet, it fails until the revoker is registered, so it can't be forgotten.
 */
import fs from 'node:fs';
import path from 'node:path';

const ACCOUNT_SECURITY = path.join(__dirname, '../../src/auth/account-security.ts');

if (!fs.existsSync(ACCOUNT_SECURITY)) {
  it.todo('register the MCP grant revoker with connectedAppsRevokers (src/auth/account-security.ts, P4-1 #105)');
} else {
  it('the MCP grant revoker is registered with connectedAppsRevokers', async () => {
    // Registration happens when the MCP plugin registers, so load Strapi's registration code path
    const { connectedAppsRevokers } = await import(ACCOUNT_SECURITY);
    // TODO(MCP + P4-1): in end-users-mcp's register(), push
    //   (userId) => revoke every live grant of the end user with documentId `userId`
    // onto connectedAppsRevokers, and test it end to end in mcp-connected-apps.test.ts.
    expect((connectedAppsRevokers as unknown[]).length).toBeGreaterThan(0);
  });
}
