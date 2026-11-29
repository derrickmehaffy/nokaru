import path from 'node:path';

import type { Core } from '@strapi/strapi';
import { defineAuth } from '@strapi/plugin-end-users/auth';
import { emailOTP } from '@strapi/plugin-end-users/auth/plugins';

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

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Plugin => ({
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
  email: {
    config: {
      // Development and tests: every email is a JSON file in .tmp/emails (see
      // providers/email-file). Production providers are chosen by EMAIL_PROVIDER (task E1).
      provider: '@nokaru/provider-email-file',
      providerOptions: {
        dir: env('EMAIL_FILE_DIR', path.join(process.cwd(), '.tmp', 'emails')),
      },
      settings: {
        defaultFrom: env('EMAIL_FROM', 'Nokaru <no-reply@example.test>'),
        defaultReplyTo: env('EMAIL_REPLY_TO', 'no-reply@example.test'),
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

export default config;
