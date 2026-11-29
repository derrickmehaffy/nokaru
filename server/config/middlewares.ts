import type { Core } from '@strapi/strapi';

const config: Core.Config.Middlewares = [
  'strapi::logger',
  'strapi::errors',
  // gzip/br for JSON over 1 KB (harmless if Strapi Cloud's proxy also compresses)
  { name: 'strapi::compression', config: { threshold: 1024 } },
  'strapi::security',
  'strapi::cors',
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
