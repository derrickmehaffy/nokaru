import type { Core } from '@strapi/strapi';

import { defaultConfig, type McpPluginConfig } from '../config';
import { hostOriginGuard } from '../lib/guards';

declare const strapi: Core.Strapi;

/** The plugin's configuration, with its defaults. */
export const pluginConfig = (): McpPluginConfig => ({
  ...defaultConfig,
  ...(strapi.config.get('plugin::end-users-mcp') as Partial<McpPluginConfig> | undefined),
});

const guard = hostOriginGuard(pluginConfig);
const open = { auth: false as const, middlewares: [guard] };

/**
 * Content API routes under /api/end-users-mcp. They carry no Strapi auth: the plugin checks its own
 * tokens. Every route runs the Host/Origin guard first.
 */
export default {
  'content-api': {
    type: 'content-api',
    routes: [
      { method: 'POST', path: '/mcp', handler: 'mcp.post', config: open },
      { method: 'GET', path: '/mcp', handler: 'mcp.notAllowed', config: open },
      { method: 'DELETE', path: '/mcp', handler: 'mcp.notAllowed', config: open },
    ],
  },
};
