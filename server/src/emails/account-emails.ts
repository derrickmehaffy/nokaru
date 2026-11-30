/**
 * Nokaru's account-security emails (phase 4, P4-3). Their templates are the site's
 * (src/emails/templates.ts, #119), registered with the others by src/emails/senders; this file sends
 * them:
 * - `nokaru.change-email-approve`: to the CURRENT address, to approve a change of address (the
 *   plugin's own `change-email` text only fits the new-address mail, EU-023);
 * - `nokaru.two-factor-enabled`, `nokaru.two-factor-disabled`, `nokaru.backup-codes-regenerated`,
 *   `nokaru.password-changed`: notices to the user's own address, so a change they didn't make
 *   doesn't go unnoticed. The password notice has no link at all.
 * None of them carries the user's name (SEC-049): the account holder sets it, so whoever holds a
 * stolen session could put a convincing message above the real approval link.
 */
import type { Core } from '@strapi/strapi';

import { deviceLabel } from '../lib/device-label';
import { EXPIRES_IN } from './senders';

export type AccountEmail =
  | 'change-email-approve'
  | 'two-factor-enabled'
  | 'two-factor-disabled'
  | 'backup-codes-regenerated'
  | 'password-changed';
export const templateKey = (name: AccountEmail) => `nokaru.${name}`;

/**
 * The device a security notice names, from the request's User-Agent, as **fixed phrases only**:
 * - the app: "the Nokaru app on Android 16". The Android major version is digits only; the app's
 *   version and device model are never used, since a crafted User-Agent could put text there;
 * - a browser: "Chrome on Linux" and the like, both names from deviceLabel()'s fixed lists;
 * - anything else: "an unknown device".
 * Never the header as it came, and never free text from it: the template's text version is raw, and
 * a notice is where a crafted line ("call support at …") would do harm (SEC-049; security's note on
 * #128). "Turned on from {{ device }}" reads as a phrase.
 */
const BROWSER_PHRASE = /^(?:(?:Edge|Firefox|Opera|Chrome|Safari)(?: on (?:iPhone|iPad|Android|Windows|macOS|ChromeOS|Linux))?|iPhone|iPad|Android|Windows|macOS|ChromeOS|Linux)$/;

export const deviceForEmail = (userAgent: string | null | undefined): string => {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 512) : '';
  const app = /^Nokaru\/[^ ]{1,20} \(Android (\d{1,3})(?:[.\d]*);/.exec(ua);
  if (app) return `the Nokaru app on Android ${app[1]}`;
  if (/^Nokaru\//.test(ua) || /^okhttp\//i.test(ua)) return 'the Nokaru app';
  const label = deviceLabel(ua);
  return BROWSER_PHRASE.test(label) ? label : 'an unknown device';
};

/** When a change was made, in the user's own time zone (their profile's), with the zone named. */
export const changedAtFor = (when: Date, timeZone: string | null | undefined): string => {
  const zone = typeof timeZone === 'string' && timeZone ? timeZone : 'UTC';
  try {
    return `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: zone }).format(when)} (${zone})`;
  } catch {
    return `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(when)} (UTC)`;
  }
};

/**
 * `n***@example.com`: enough to recognise an address, not enough to read it off a screen. The same
 * as the end-users plugin's own mask (`utils/mask-email.ts`, used for the "email changed" notice), so
 * both change-of-address emails show the new address alike (tested against it).
 */
export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf('@');
  if (at < 1) return `${email.slice(0, 1)}***`;
  return `${email.slice(0, 1)}***${email.slice(at)}`;
};

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const localeOf = (locale: unknown) => (typeof locale === 'string' && locale.length <= 16 && LOCALE.test(locale) ? locale : undefined);

const strapiOf = (): Core.Strapi => (globalThis as unknown as { strapi: Core.Strapi }).strapi;

/**
 * Sends one of these emails once the current transaction commits (at once outside one). A failure is
 * logged, never thrown: the change the user made stands either way.
 */
export const sendAccountEmail = (name: AccountEmail, to: string, data: Record<string, unknown>, locale?: unknown): Promise<void> => {
  const strapi = strapiOf();
  const work = () =>
    strapi
      .plugin('email')
      .service('templates')
      .sendTemplate(templateKey(name), to, { appName: 'Nokaru', ...data }, { locale: localeOf(locale) }) as Promise<void>;
  const run = () => {
    work().catch((error: unknown) => strapi.log.error(`[account-emails] ${name} could not be sent (${(error as Error)?.message})`));
  };
  return strapi.db.transaction(({ onCommit }: { onCommit(cb: () => void): void }) => {
    onCommit(run);
  }) as Promise<void>;
};

/**
 * The user's address, locale and time zone (their profile's), by Better Auth user id (the end-users
 * documentId). No name (SEC-049).
 */
export const recipientOf = async (userId: string) => {
  const user = (await strapiOf()
    .db.query('plugin::end-users.user')
    .findOne({ where: { documentId: userId }, select: ['id', 'email', 'preferredLocale'] })) as { id: number; email: string; preferredLocale?: string | null } | null;
  if (!user) return null;
  const profile = (await strapiOf()
    .db.query('plugin::end-users.profile')
    .findOne({ where: { user: { id: user.id } }, select: ['timezone'] })) as { timezone?: string | null } | null;
  return { email: user.email, preferredLocale: user.preferredLocale, timezone: profile?.timezone ?? null };
};

/** Better Auth's `user.changeEmail.sendChangeEmailConfirmation`: the approval, to the current address. */
export const sendChangeEmailApproval = async (input: { user: { email: string; name?: string | null; preferredLocale?: unknown }; newEmail: string; url: string }) => {
  await sendAccountEmail(
    'change-email-approve',
    input.user.email,
    { newEmailMasked: maskEmail(input.newEmail), url: input.url, expiresIn: EXPIRES_IN.link },
    input.user.preferredLocale,
  );
};
