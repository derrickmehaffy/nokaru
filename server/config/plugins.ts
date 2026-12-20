import type { Core } from '@strapi/strapi';
import { defineAuth } from '@strapi/plugin-end-users/auth';
import { emailOTP } from '@strapi/plugin-end-users/auth/plugins';

import { accountSecurity } from '../src/auth/account-security';
import { emailSendLimits } from '../src/auth/email-send-limits';
import { authRateLimitStorage } from '../src/auth/rate-limit-storage';
import { sessionPrivacy } from '../src/auth/session-privacy';
import { webSessionFields } from '../src/auth/web-session';
import { sendChangeEmailApproval } from '../src/emails/account-emails';
import { emailConfigForLoad } from '../src/lib/email-config';
import { publicUrlFrom } from '../src/lib/public-url';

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
      // TRUSTED_ORIGINS only. App-only links send a browser to the API's own open-in-app path
      // (src/api/links), which redirects to the website, so the website needn't be listed. An empty
      // TRUSTED_ORIGINS= (as in .env.example) means none, not one empty origin
      trustedOrigins: [...(env.array('TRUSTED_ORIGINS', []) ?? []).map((o) => String(o).trim()).filter(Boolean)],
      // On everywhere by default. The test harness turns it off, since every test request
      // comes from 127.0.0.1 and Better Auth allows only a few sign-ins per address per window.
      rateLimit: {
        enabled: env.bool('AUTH_RATE_LIMIT_ENABLED', true),
        // The sign-in second step has no user session yet, so it is limited per address, on top of
        // the two-factor row's own lockout. The account changes are limited per user
        // (src/auth/account-security.ts, SEC-043).
        customRules: {
          '/two-factor/verify-totp': { window: 15 * 60, max: 10 },
          '/two-factor/verify-backup-code': { window: 15 * 60, max: 10 },
        },
      },
      // Sign-up, "Require email verification" and the default role are admin settings in the
      // plugin; src/bootstrap/auth-settings.ts sets them as code on every start.
      auth: defineAuth({
        // SEC-065: Better Auth's rate limits keyed only as an HMAC, in the shared attempts table,
        // never as the raw `<ip>|<path>` its own database storage kept (src/auth/rate-limit-storage.ts)
        rateLimit: { customStorage: authRateLimitStorage },
        // sessionPrivacy: sessions keep no IP address (SEC-046); accountSecurity: phase 4 (P4-1)
        // emailSendLimits: per target address, not per IP (sends to one mailbox stay bounded)
        plugins: [
          // disableSignUp (SEC-057): a code is never a way to create an account. An unknown address
          // gets the same 200 and no email; signing in with any code for it is INVALID_OTP
          emailOTP({ otpLength: 6, expiresIn: 600, disableSignUp: true }),
          sessionPrivacy(),
          // The web session's kind and idle time (docs/contracts/web-session.md §2)
          webSessionFields(),
          accountSecurity(),
          emailSendLimits({ dailyCeiling: env.int('EMAIL_SEND_DAILY_CEILING', 500) }),
        ],
        // The approval mail to the current address has its own template (EU-023)
        user: { changeEmail: { sendChangeEmailConfirmation: sendChangeEmailApproval } },
      }),
    },
  },
  // The Claude connector (spec §14). Client ID metadata documents are fetched only from these hosts.
  'end-users-mcp': {
    enabled: true,
    resolve: './src/plugins/end-users-mcp',
    config: {
      // NOKARU_PUBLIC_URL, else CLOUD_APP_URL, else PUBLIC_URL (src/lib/public-url.ts)
      publicUrl: publicUrlFrom({ NOKARU_PUBLIC_URL: env('NOKARU_PUBLIC_URL', ''), CLOUD_APP_URL: env('CLOUD_APP_URL', ''), PUBLIC_URL: env('PUBLIC_URL', '') }).url,
      allowedClientIdHosts: (env.array('MCP_ALLOWED_CLIENT_ID_HOSTS', ['claude.ai']) ?? ['claude.ai']).map((h) => String(h).trim()).filter(Boolean),
      // M7b: the write scope; the consent screen offers write levels when Claude asks for it, and it
      // is granted only when the user picks one
      writeScope: 'nokaru.write',
      // Linked from the consent screen (https only)
      privacyPolicyUrl: env('MCP_PRIVACY_POLICY_URL', 'https://nokaru.app/privacy#connector'),
    },
  },
  // The "Nokaru" admin area: sign-up approval (N1), then stats, account tools and notices
  'nokaru-admin': {
    enabled: true,
    resolve: './src/plugins/nokaru-admin',
  },
  // Temporary admin-only diagnostics (GET /admin-debug/xff); removed once PROXY_MAX_IPS is set
  'nokaru-ops': {
    enabled: true,
    resolve: './src/plugins/nokaru-ops',
  },
  upload: {
    config: {
      // The body parser refuses any file over 4 MB first (config/middlewares.ts, lib/image.ts), so
      // this says the same instead of the upload plugin's default. The app sends photos resized to
      // 1568 px at JPEG quality 0.8, well under it. A test keeps it equal to MAX_IMAGE_BYTES
      sizeLimit: 4 * 1024 * 1024,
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
  // Never throws: `strapi build` loads this too. register() refuses a bad setup at start.
  const email = emailConfigForLoad(params.env);
  if (email) plugins.email = { config: email };
  return plugins;
};

export default config;
