import type { Core } from '@strapi/strapi';

import { defaultConfig, validateConfig, type McpPluginConfig } from './config';
import mcp from './controllers/mcp';
import oauth from './controllers/oauth';
import { mcpBodyLimit } from './middlewares/mcp-body';
import { requirePublicUrl } from './middlewares/require-public-url';
import { revokeOnStanding } from './middlewares/revoke-on-standing';
import { wellKnown } from './middlewares/well-known';
import routes, { pluginConfig } from './routes';
import audit from './services/audit';
import clients from './services/clients';
import grants from './services/grants';
import maintenance from './services/maintenance';
import registry from './services/registry';
import sharing from './services/sharing';
import oauthService from './services/oauth';
import tokens from './services/tokens';
import mcpAudit from './content-types/mcp-audit/schema.json';
import mcpClient from './content-types/mcp-client/schema.json';
import mcpCode from './content-types/mcp-code/schema.json';
import mcpFamily from './content-types/mcp-family/schema.json';
import mcpGrant from './content-types/mcp-grant/schema.json';
import mcpToken from './content-types/mcp-token/schema.json';

/**
 * `end-users-mcp`: a Claude connector for the end-users plugin (spec §14). Generic: the app
 * registers its own read-only tools. So far: the private stores, the Host/Origin guard, the audit
 * log, discovery (PRM and AS metadata), the 401 bearer gate, the OAuth authorization server and the
 * MCP endpoint with its tool registry.
 */
export default {
  config: {
    default: defaultConfig,
    validator: (config: McpPluginConfig) => validateConfig({ ...defaultConfig, ...config }),
  },
  contentTypes: {
    'mcp-client': { schema: mcpClient },
    'mcp-grant': { schema: mcpGrant },
    'mcp-code': { schema: mcpCode },
    'mcp-family': { schema: mcpFamily },
    'mcp-token': { schema: mcpToken },
    'mcp-audit': { schema: mcpAudit },
  },
  controllers: { mcp, oauth },
  services: { audit, tokens, clients, grants, oauth: oauthService, maintenance, registry, sharing },
  routes,
  register({ strapi }: { strapi: Core.Strapi }) {
    // SEC-055: in production without an https PUBLIC_URL, every connector route answers 503
    strapi.server.use(requirePublicUrl(pluginConfig, strapi.log) as never);
    // The discovery documents live at the site root, outside /api
    strapi.server.use(wellKnown(pluginConfig) as never);
    // Before the body parser: an MCP body over 64 KB is refused unread (SEC-030)
    strapi.server.use(mcpBodyLimit() as never);
    // A demotion or a ban revokes the user's grants and tokens (SEC-021)
    strapi.documents.use(revokeOnStanding(strapi) as never);
    // Turning two-step sign-in on and a new password (changed or reset) disconnect the user's apps
    // (SEC-042 follow-up): the host's account security calls every revoker on this shared list,
    // with the user's documentId. The list is a global, so the compiled copy and a test share it.
    const key = Symbol.for('nokaru.connectedAppsRevokers');
    const shared = globalThis as unknown as Record<symbol, Array<(userId: string) => Promise<void>> | undefined>;
    const revokers = (shared[key] ??= []);
    revokers.push(async (documentId: string) => {
      const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
      if (user) await strapi.plugin('end-users-mcp').service('oauth').revokeUser(user.id);
    });
  },
  bootstrap({ strapi }: { strapi: Core.Strapi }) {
    // SEC-026: the daily purge of expired codes, tokens, families, registrations and old audit rows
    strapi.cron.add({
      endUsersMcpPurge: {
        task: async () => {
          const done = await strapi.plugin('end-users-mcp').service('maintenance').purge();
          strapi.log.info(`[end-users-mcp] purged ${Object.entries(done).map(([k, v]) => `${v} ${k}`).join(', ')}`);
        },
        options: { rule: '41 3 * * *', tz: 'UTC' },
      },
    });
  },
};
