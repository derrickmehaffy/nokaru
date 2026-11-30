/**
 * The wiring between the auth emails and Nokaru's own templates (`src/emails/templates.ts`, the
 * site's). The end-users plugin keeps doing all the deciding: who gets which email and when (no
 * welcome for a change of address, none to a banned recipient, links built from server.url). Only
 * the template it sends with is swapped, at the send:
 *
 * | The plugin sends              | Nokaru sends                  |
 * |-------------------------------|-------------------------------|
 * | `end-users.verify-email`      | `nokaru.verify-email`         |
 * | `end-users.change-email` (to the new address) | `nokaru.change-email-confirm` |
 * | `end-users.reset-password`    | `nokaru.reset-password`       |
 * | `end-users.email-otp`         | `nokaru.email-code`           |
 * | `end-users.email-changed`     | `nokaru.email-changed`        |
 * | `end-users.welcome`           | `nokaru.welcome`              |
 *
 * Each gets `appName` and, for a link or a code, `expiresIn` in minutes. The approval email to the
 * CURRENT address (`nokaru.change-email-approve`) and the security notices are sent by
 * `account-emails.ts` (#109); `nokaru.approved` by `approved.ts` here.
 */
import type { Core } from '@strapi/strapi';

import { nokaruEmailTemplates } from '../templates';

export const APP_NAME = 'Nokaru';

/**
 * How long each link or code works, in minutes, as Better Auth is configured: verification and
 * reset links an hour (its defaults, `emailVerification.expiresIn` and
 * `resetPasswordTokenExpiresIn`), the emailed code 10 minutes (`emailOTP({ expiresIn: 600 })`).
 */
export const EXPIRES_IN = { link: 60, code: 10 } as const;

type Data = Record<string, unknown>;

/** The plugin's template key → Nokaru's, and what Nokaru's needs on top of the plugin's data. */
export const ROUTES: Record<string, { key: string; extra: (data: Data) => Data }> = {
  'end-users.verify-email': { key: 'nokaru.verify-email', extra: () => ({ expiresIn: EXPIRES_IN.link }) },
  'end-users.change-email': { key: 'nokaru.change-email-confirm', extra: () => ({ expiresIn: EXPIRES_IN.link }) },
  'end-users.reset-password': { key: 'nokaru.reset-password', extra: () => ({ expiresIn: EXPIRES_IN.link }) },
  'end-users.email-otp': { key: 'nokaru.email-code', extra: () => ({ expiresIn: EXPIRES_IN.code }) },
  'end-users.email-changed': { key: 'nokaru.email-changed', extra: () => ({}) },
  'end-users.welcome': { key: 'nokaru.welcome', extra: () => ({}) },
};

/**
 * The templates `account-emails.ts` (#109) registers itself. Registering a key twice throws, so
 * they're left to it here; once both are in, it registers these definitions instead of its own.
 */
const REGISTERED_ELSEWHERE = new Set([
  'nokaru.change-email-approve',
  'nokaru.two-factor-enabled',
  'nokaru.two-factor-disabled',
  'nokaru.backup-codes-regenerated',
  'nokaru.password-changed',
]);

type Templates = {
  register(key: string, definition: { description: string; variables: unknown[]; defaults: { subject: string; html: string; text: string } }): void;
  sendTemplate(key: string, to: string, data: Data, opts?: { locale?: string }): Promise<unknown>;
};
const templatesOf = (strapi: Core.Strapi) => strapi.plugin('email').service('templates') as Templates & { [ROUTED]?: true };
const ROUTED = Symbol.for('nokaru.emails.routed');

/** Registers Nokaru's templates with the email plugin. Call it from `register()`. */
export const registerNokaruEmails = (strapi: Core.Strapi) => {
  const templates = templatesOf(strapi);
  for (const { key, ...definition } of nokaruEmailTemplates()) {
    if (!REGISTERED_ELSEWHERE.has(key)) templates.register(key, definition);
  }
};

/**
 * Whether an emailed sign-in code may go to `email`. Not to an account with two-step sign-in on: it
 * signs in with its password and authenticator app only (SEC-041a refuses the code anyway). The
 * address is looked up for every sign-in code, so the answer takes the same time either way, and
 * the API answer never changes (the send happens after it).
 */
const codeAllowed = async (strapi: Core.Strapi, email: string): Promise<boolean> => {
  const row = (await strapi.db
    .query('plugin::end-users.user')
    .findOne({ where: { email: email.trim().toLowerCase() }, select: ['twoFactorEnabled'] })) as { twoFactorEnabled?: boolean | null } | null;
  return row?.twoFactorEnabled !== true;
};

/**
 * Sends the plugin's auth emails with Nokaru's templates (the table above), by wrapping the email
 * plugin's `sendTemplate`. Other keys pass through untouched. Call it from `bootstrap()`, before any
 * other wrapper that reads the plugin's keys (the send limits), so that wrapper sees them first.
 */
export const routeAuthEmails = (strapi: Core.Strapi) => {
  const templates = templatesOf(strapi);
  if (templates[ROUTED]) return;
  const original = templates.sendTemplate.bind(templates);
  templates.sendTemplate = async (key, to, data, opts) => {
    const route = ROUTES[key];
    if (!route) return original(key, to, data, opts);
    if (key === 'end-users.email-otp' && data.type === 'sign-in' && !(await codeAllowed(strapi, to))) {
      strapi.log.info('[emails] no sign-in code sent: the account uses two-step sign-in');
      return undefined;
    }
    return original(route.key, to, { ...data, appName: APP_NAME, ...route.extra(data) }, opts);
  };
  templates[ROUTED] = true;
};
