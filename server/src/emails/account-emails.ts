/**
 * Nokaru's account-security emails (phase 4, P4-3), as templates of the email plugin: the owner can
 * edit their subject and body in the admin, per locale, like the end-users plugin's own. These are
 * the defaults.
 * - `nokaru.change-email-approve`: to the CURRENT address, to approve a change of address. The
 *   end-users plugin sends its `change-email` template for this and for the confirmation to the new
 *   address alike, and its text only fits the second (EU-023).
 * - `nokaru.two-factor-enabled`, `nokaru.two-factor-disabled`, `nokaru.backup-codes-regenerated`,
 *   `nokaru.password-changed`: notices to the user's own address, so a change they didn't make
 *   doesn't go unnoticed. The password notice has no link at all: it points to the app's own
 *   "Forgot password", never to a link that could sign anyone in.
 * None of them carries the user's name (SEC-049): the account holder sets it, so whoever holds a
 * stolen session could put a convincing message above the real approval link. They greet "Hi,".
 */
import type { Core } from '@strapi/strapi';

const secretLink = (name: string) => ({ name, secret: true, url: true });

export type AccountEmail =
  | 'change-email-approve'
  | 'two-factor-enabled'
  | 'two-factor-disabled'
  | 'backup-codes-regenerated'
  | 'password-changed';
export const templateKey = (name: AccountEmail) => `nokaru.${name}`;

const lines = (...l: string[]) => l;
const html = (l: string[]) => l.filter(Boolean).map((p) => (p.startsWith('<') ? p : `<p>${p}</p>`)).join('\n');
const text = (l: string[]) => l.map((p) => p.replace(/<[^>]+>/g, '')).join('\n\n');

const NOT_YOU = "If this wasn't you, change your password right away and turn two-factor back on in Settings › Security.";

const TEMPLATES: Array<{ name: AccountEmail; description: string; variables: Array<string | ReturnType<typeof secretLink>>; subject: string; body: string[]; textBody?: string[] }> = [
  {
    name: 'change-email-approve',
    description: 'Sent to the CURRENT address when a user asks to change their email address: the link approves the change.',
    variables: ['appName', 'newEmailMasked', secretLink('url')],
    subject: 'Approve changing your {{ appName }} email address',
    body: lines(
      'Hi,',
      'You asked to change the email address of your {{ appName }} account to {{ newEmailMasked }}. Follow this link to approve it; we will then send a confirmation link to the new address.',
      '<p><a href="{{ url }}">Approve the change</a></p>',
      "If you didn't ask for this, ignore this email: nothing changes. Then change your password, since someone signed in as you.",
    ),
    textBody: lines(
      'Hi,',
      'You asked to change the email address of your {{ appName }} account to {{ newEmailMasked }}. Follow this link to approve it; we will then send a confirmation link to the new address:',
      '{{ url }}',
      "If you didn't ask for this, ignore this email: nothing changes. Then change your password, since someone signed in as you.",
    ),
  },
  {
    name: 'two-factor-enabled',
    description: 'Sent when a user turns two-factor authentication on.',
    variables: ['appName'],
    subject: 'Two-factor authentication is on',
    body: lines(
      'Hi,',
      'Two-factor authentication is now on for your {{ appName }} account: signing in needs your password and a code from your authenticator app.',
      'For your security, your other devices were signed out, and connected apps (like Claude) were disconnected. Reconnect them in Connected apps if you use them.',
      "If this wasn't you, change your password right away.",
    ),
  },
  {
    name: 'two-factor-disabled',
    description: 'Sent when a user turns two-factor authentication off.',
    variables: ['appName'],
    subject: 'Two-factor authentication was turned off',
    body: lines('Hi,', 'Two-factor authentication was turned off for your {{ appName }} account.', NOT_YOU),
  },
  {
    name: 'password-changed',
    description: 'Sent when the password of an account is changed or reset. No link: it points to the normal password reset.',
    variables: ['appName'],
    subject: 'Your password was changed',
    body: lines(
      'Hi,',
      'The password of your {{ appName }} account was just changed. You were signed out on your other devices, and connected apps (like Claude) were disconnected.',
      "If this wasn't you, reset your password now: open {{ appName }}, choose Sign in, then \"Forgot password\".",
    ),
  },
  {
    name: 'backup-codes-regenerated',
    description: "Sent when a user makes new two-factor backup codes (the old ones stop working).",
    variables: ['appName'],
    subject: 'New two-factor backup codes',
    body: lines(
      'Hi,',
      'New backup codes were made for your {{ appName }} account. The old ones no longer work.',
      NOT_YOU,
    ),
  },
];

/** Registers the templates with the email plugin. Call it from `register()`. */
export const registerAccountEmails = (strapi: Core.Strapi) => {
  const templates = strapi.plugin('email').service('templates');
  for (const t of TEMPLATES) {
    templates.register(templateKey(t.name), {
      description: t.description,
      variables: t.variables,
      defaults: { subject: t.subject, html: html(t.body), text: text(t.textBody ?? t.body) },
    });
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

/** The user's address and locale, by Better Auth user id (the end-users documentId). No name (SEC-049). */
export const recipientOf = async (userId: string) =>
  (await strapiOf()
    .db.query('plugin::end-users.user')
    .findOne({ where: { documentId: userId }, select: ['email', 'preferredLocale'] })) as {
    email: string;
    preferredLocale?: string | null;
  } | null;

/** Better Auth's `user.changeEmail.sendChangeEmailConfirmation`: the approval, to the current address. */
export const sendChangeEmailApproval = async (input: { user: { email: string; name?: string | null; preferredLocale?: unknown }; newEmail: string; url: string }) => {
  await sendAccountEmail(
    'change-email-approve',
    input.user.email,
    { newEmailMasked: maskEmail(input.newEmail), url: input.url },
    input.user.preferredLocale,
  );
};
