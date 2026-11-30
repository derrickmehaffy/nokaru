import type { Core } from '@strapi/strapi';

import { defaultConfig, type McpPluginConfig } from '../config';
import { bearerGate } from '../lib/bearer-gate';
import { hostOriginGuard } from '../lib/guards';
import { mcpBodyRoute } from '../middlewares/mcp-body';

declare const strapi: Core.Strapi;

/** The plugin's configuration, with its defaults. */
export const pluginConfig = (): McpPluginConfig => ({
  ...defaultConfig,
  ...(strapi.config.get('plugin::end-users-mcp') as Partial<McpPluginConfig> | undefined),
});

const guard = hostOriginGuard(pluginConfig);
const open = { auth: false as const, middlewares: [guard] };
const gate = bearerGate(pluginConfig, (raw, resource) => strapi.plugin('end-users-mcp').service('tokens').verifyAccess(raw, resource));
const protectedRoute = { auth: false as const, middlewares: [guard, mcpBodyRoute(), gate] };

/**
 * Content API routes under /api/end-users-mcp. They carry no Strapi auth: the plugin checks its own
 * tokens. Every route runs the Host/Origin guard first; the MCP endpoint then the bearer gate.
 */
export default {
  'content-api': {
    type: 'content-api',
    routes: [
      { method: 'POST', path: '/mcp', handler: 'mcp.post', config: protectedRoute },
      { method: 'GET', path: '/mcp', handler: 'mcp.notAllowed', config: open },
      { method: 'DELETE', path: '/mcp', handler: 'mcp.notAllowed', config: open },
      { method: 'GET', path: '/authorize', handler: 'oauth.authorize', config: open },
      { method: 'POST', path: '/authorize/sign-in', handler: 'oauth.signIn', config: open },
      { method: 'GET', path: '/authorize/two-factor', handler: 'oauth.twoFactorForm', config: open },
      { method: 'POST', path: '/authorize/two-factor', handler: 'oauth.twoFactor', config: open },
      { method: 'POST', path: '/authorize/consent', handler: 'oauth.consent', config: open },
      { method: 'POST', path: '/token', handler: 'oauth.token', config: open },
      { method: 'POST', path: '/register', handler: 'oauth.register', config: open },
      { method: 'POST', path: '/revoke', handler: 'oauth.revoke', config: open },
    ],
  },
};
