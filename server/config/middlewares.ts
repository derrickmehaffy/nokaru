import type { Core } from '@strapi/strapi';

import { corsOrigins } from '../src/lib/cors-origins';
import { WEB_ORIGINS } from '../src/lib/site';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Middlewares => [
  'strapi::logger',
  // Cache-Control for /api: public only for an anonymous 200 recipe read, private, no-store otherwise.
  // Outside strapi::errors, so it sees the final answer, a thrown error's included (SEC-037).
  'global::cache-control',
  'strapi::errors',
  // gzip/br for JSON over 1 KB (harmless if Strapi Cloud's proxy also compresses)
  { name: 'strapi::compression', config: { threshold: 1024 } },
  'strapi::security',
  // Only the public URL (src/lib/public-url.ts; and localhost outside production): not
  // every Origin, as the default reflects
  {
    name: 'strapi::cors',
    // and the web app's origins (docs/contracts/web-session.md §1), each by exact match, with the
    // web's CSRF header. Never `*`: a credentialed answer names the one origin, with Vary: Origin
    config: {
      origin: [...corsOrigins({ NOKARU_PUBLIC_URL: env('NOKARU_PUBLIC_URL', ''), CLOUD_APP_URL: env('CLOUD_APP_URL', ''), PUBLIC_URL: env('PUBLIC_URL', ''), NODE_ENV: env('NODE_ENV') }), ...WEB_ORIGINS],
      headers: ['Content-Type', 'Authorization', 'Origin', 'Accept', 'X-Nokaru-Web'],
    },
  },
  'strapi::poweredBy',
  'strapi::query',
  // One photo is at most 4 MB (lib/image MAX_IMAGE_BYTES): refused while uploading, not after.
  // This applies to every multipart upload, the admin's media library included.
  // DELETE bodies are parsed too: DELETE /api/me carries the password re-check.
  {
    name: 'strapi::body',
    config: { formidable: { maxFileSize: 4 * 1024 * 1024 }, parsedMethods: ['POST', 'PUT', 'PATCH', 'DELETE'] },
  },
  // Temp files of an upload no controller consumed (a refused or unauthenticated request) are deleted
  'global::upload-cleanup',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
  // The web session (docs/contracts/web-session.md): its cookie, CSRF, lifetimes and refusals, handed
  // on as a Bearer before the auth strategy and two-factor-required see the request
  'global::web-session',
  // EU-001: one constant body for every successful sign-up (no account enumeration)
  'global::sign-up-constant-body',
  // SEC-041b: a user with two-factor on uses the API only from a session that passed it
  'global::two-factor-required',
  'global::well-known',
];

export default config;
