import type { Core } from '@strapi/strapi';
import { defineAuth } from '@strapi/plugin-end-users/auth';
import { emailOTP } from '@strapi/plugin-end-users/auth/plugins';

import { emailConfig } from '../src/lib/email-config';

const allowedMediaTypes = [
  'image/*',
  'video/*',
  'audio/*',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.*',
  'text/plain',
  'text/csv',
];

const deniedTypes = [
  'image/svg+xml',
  'application/vnd.microsoft.portable-executable',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-executable',
  'application/x-dosexec',
  'application/x-sh',
  'text/x-shellscript',
  'application/x-mach-binary',
];

const base = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Plugin => ({
  'end-users': {
    enabled: true,
    resolve: './src/plugins/end-users',
    config: {
      secret: env('END_USERS_SECRET'),
      appName: 'Nokaru',
      // An empty TRUSTED_ORIGINS= (as in .env.example) means none, not one empty origin
      trustedOrigins: (env.array('TRUSTED_ORIGINS', []) ?? []).map((o) => String(o).trim()).filter(Boolean),
      // On everywhere by default. The test harness turns it off, since every test request
      // comes from 127.0.0.1 and Better Auth allows only a few sign-ins per address per window.
      rateLimit: { enabled: env.bool('AUTH_RATE_LIMIT_ENABLED', true) },
      // Sign-up, "Require email verification" and the default role are admin settings in the
      // plugin; src/bootstrap/auth-settings.ts sets them as code on every start.
      auth: defineAuth({
        plugins: [emailOTP({ otpLength: 6, expiresIn: 600 })],
      }),
    },
  },
  // Response cache for the public recipe library only (memory store: per instance, lost on
  // restart). Requests with an Authorization header or a cookie pass through uncached (hitpass).
  'rest-cache': {
    config: {
      provider: { name: 'memory', options: { maxSize: 500 } },
      strategy: {
        maxAge: 3_600_000,
        enableEtag: true,
        enableXCacheHeaders: true,
        keys: { useQueryParams: true },
        contentTypes: ['api::recipe.recipe'],
      },
    },
  },
  upload: {
    config: {
      security: {
        allowedTypes: allowedMediaTypes,
        deniedTypes,
      },
    },
  },
});

/**
 * EMAIL_PROVIDER: file (dev/test), strapi-cloud (production: Cloud's built-in sender, so there is
 * no email config at all), nodemailer or resend. See src/lib/email-config.ts.
 */
const config = (params: Core.Config.Shared.ConfigParams): Core.Config.Plugin => {
  const plugins = base(params);
  const email = emailConfig(params.env);
  if (email) plugins.email = { config: email };
  return plugins;
};

export default config;
