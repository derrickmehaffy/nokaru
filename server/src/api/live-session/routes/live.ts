/**
 * Live gym logging, the app's endpoints (docs/contracts/mcp-live-gym.md §2–§3): Members with an app
 * session only. An MCP access token is unknown to end-users, so it is a 401 here.
 */
const member = {
  policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
};

export default {
  routes: [
    { method: 'PUT', path: '/me/live-session', handler: 'live.put', config: member },
    { method: 'DELETE', path: '/me/live-session', handler: 'live.remove', config: member },
    { method: 'GET', path: '/me/live-commands', handler: 'live.pending', config: member },
    { method: 'POST', path: '/me/live-commands/:clientId/result', handler: 'live.result', config: member },
    // mcp-voice-control.md §3
    { method: 'GET', path: '/me/live-start-request', handler: 'live.startRequest', config: member },
    { method: 'DELETE', path: '/me/live-start-request', handler: 'live.removeStartRequest', config: member },
  ],
};
