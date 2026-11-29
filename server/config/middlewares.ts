import type { Core } from '@strapi/strapi';

import { corsOrigins } from '../src/lib/cors-origins';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Middlewares => [
  'strapi::logger',
  'strapi::errors',
  // gzip/br for JSON over 1 KB (harmless if Strapi Cloud's proxy also compresses)
  { name: 'strapi::compression', config: { threshold: 1024 } },
  'strapi::security',
  // Only PUBLIC_URL (and localhost outside production): not every Origin, as the default reflects
  { name: 'strapi::cors', config: { origin: corsOrigins({ PUBLIC_URL: env('PUBLIC_URL', ''), NODE_ENV: env('NODE_ENV') }) } },
  'strapi::poweredBy',
  'strapi::query',
  'strapi::body',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
  // EU-001: one constant body for every successful sign-up (no account enumeration)
  'global::sign-up-constant-body',
  'global::well-known',
];

export default config;
