import { defaultConfig, validateConfig, type McpPluginConfig } from './config';
import mcp from './controllers/mcp';
import routes from './routes';
import audit from './services/audit';
import mcpAudit from './content-types/mcp-audit/schema.json';
import mcpClient from './content-types/mcp-client/schema.json';
import mcpCode from './content-types/mcp-code/schema.json';
import mcpGrant from './content-types/mcp-grant/schema.json';
import mcpToken from './content-types/mcp-token/schema.json';

/**
 * `end-users-mcp`: a Claude connector for the end-users plugin (spec §14). Generic: the app
 * registers its own read-only tools. M1: the private stores, the Host/Origin guard, the audit log.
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
  controllers: { mcp },
  services: { audit },
  routes,
  register() {},
  bootstrap() {},
};
