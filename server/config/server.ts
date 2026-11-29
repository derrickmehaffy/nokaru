import type { Core } from '@strapi/strapi';

import { proxyConfig } from '../src/lib/proxy';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Server => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  // The public https address (Strapi Cloud domain). Emailed links (verify, reset) and the
  // assetlinks.json App Links are built from it; unset in local development.
  url: env('PUBLIC_URL', ''),
  // Unset by default (no proxy trust). PROXY_MAX_IPS=N trusts the last N X-Forwarded-For entries.
  ...(proxyConfig(env('PROXY_MAX_IPS')) ? { proxy: proxyConfig(env('PROXY_MAX_IPS')) } : {}),
  app: {
    keys: env.array('APP_KEYS')!,
  },
  webhooks: {
    populateRelations: env.bool('WEBHOOKS_POPULATE_RELATIONS', false),
  },
});

export default config;
