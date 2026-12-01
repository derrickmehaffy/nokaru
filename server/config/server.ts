import type { Core } from '@strapi/strapi';

import cronTasks from './cron-tasks';

import { proxyConfig } from '../src/lib/proxy';
import { publicUrlFrom } from '../src/lib/public-url';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Server => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  // The public https address: NOKARU_PUBLIC_URL, else CLOUD_APP_URL, else PUBLIC_URL
  // (src/lib/public-url.ts). Emailed links (verify, reset) and the assetlinks.json App Links are
  // built from it; unset in local development. On Strapi Cloud the build replaces this with
  // CLOUD_APP_URL anyway; ours is for local and self-hosted use.
  url: publicUrlFrom({ NOKARU_PUBLIC_URL: env('NOKARU_PUBLIC_URL', ''), CLOUD_APP_URL: env('CLOUD_APP_URL', ''), PUBLIC_URL: env('PUBLIC_URL', '') }).url,
  // Trust the last PROXY_MAX_IPS X-Forwarded-For entries (default 1; "off" for none). SEC-001
  ...(proxyConfig(env('PROXY_MAX_IPS')) ? { proxy: proxyConfig(env('PROXY_MAX_IPS')) } : {}),
  app: {
    keys: env.array('APP_KEYS')!,
  },
  // Daily jobs (config/cron-tasks.ts): the 90-day tombstone purge
  cron: { enabled: env.bool('CRON_ENABLED', true), tasks: cronTasks },
  webhooks: {
    populateRelations: env.bool('WEBHOOKS_POPULATE_RELATIONS', false),
  },
});

export default config;
