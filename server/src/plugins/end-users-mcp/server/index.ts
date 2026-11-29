import { defaultConfig, validateConfig, type McpPluginConfig } from './config';
import mcp from './controllers/mcp';
import oauth from './controllers/oauth';
import { wellKnown } from './middlewares/well-known';
import routes, { pluginConfig } from './routes';
import audit from './services/audit';
import clients from './services/clients';
import grants from './services/grants';
import oauthService from './services/oauth';
import tokens from './services/tokens';
import mcpAudit from './content-types/mcp-audit/schema.json';
import mcpClient from './content-types/mcp-client/schema.json';
import mcpCode from './content-types/mcp-code/schema.json';
import mcpGrant from './content-types/mcp-grant/schema.json';
import mcpToken from './content-types/mcp-token/schema.json';

/**
 * `end-users-mcp`: a Claude connector for the end-users plugin (spec §14). Generic: the app
 * registers its own read-only tools. So far: the private stores, the Host/Origin guard, the audit
 * log, discovery (PRM and AS metadata), the 401 bearer gate and the OAuth authorization server.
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
    'mcp-token': { schema: mcpToken },
    'mcp-audit': { schema: mcpAudit },
  },
  controllers: { mcp, oauth },
  services: { audit, tokens, clients, grants, oauth: oauthService },
  routes,
  register({ strapi }: { strapi: { server: { use(mw: unknown): unknown } } }) {
    // The discovery documents live at the site root, outside /api
    strapi.server.use(wellKnown(pluginConfig));
  },
  bootstrap() {},
};
