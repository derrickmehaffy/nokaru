/**
 * Nokaru's own email templates (`nokaru.<name>`), on the shared layout (`layout.ts`).
 *
 * They override the vendored end-users plugin's plain defaults, which stay untouched, and add the
 * emails the plugin doesn't send (approved, the security notices). This file only defines them:
 * the ids, subjects, HTML and text, and the variables each declares. Registering them with the email
 * plugin and sending them is wiring, done where the senders live.
 *
 * Wording: the copy deck for transactional emails (2026-11-29).
 *
 * Edit these templates in code, not in the admin email editor. A save there runs the email plugin's
 * cleaner, which removes the `<head>` and its `<style>`: the saved copy loses dark mode and the
 * narrow-screen rules (its text, colours and button survive).
 *
 * Rules the tests hold:
 *  - headings are fixed text, never a placeholder;
 *  - codes and security notices greet "Hi," and declare no name: the account holder sets the name, so
 *    whoever holds a stolen session could otherwise write a convincing line into them (SEC-049);
 *  - an email that can reach an address nobody has verified yet (verify-email, reset-password,
 *    change-email-confirm) greets "Hi there," with no name: anyone can sign up with someone else's
 *    address and up to 200 characters of name, and that text would be delivered to them;
 *  - no subject holds a code: lock screens show subjects;
 *  - the notices carry no link at all;
 *  - `expiresIn` is a number of minutes (60 for links, 10 for the email code), from the real expiry.
 */
import type { EmailContent } from './layout';
import { emailHtml, emailText } from './layout';

export type NokaruEmail =
  | 'verify-email'
  | 'welcome'
  | 'approved'
  | 'reset-password'
  | 'email-code'
  | 'change-email-approve'
  | 'change-email-confirm'
  | 'email-changed'
  | 'two-factor-enabled'
  | 'two-factor-disabled'
  | 'backup-codes-regenerated'
  | 'password-changed';

type Variable = string | { name: string; secret?: boolean; url?: boolean };

export interface NokaruEmailDefinition {
  name: NokaruEmail;
  description: string;
  variables: Variable[];
  subject: string;
  content: EmailContent;
}

/** The registry key of a template: `nokaru.<name>`. */
export const templateKey = (name: NokaruEmail) => `nokaru.${name}`;

/** A variable whose value gives access to something: the email plugin keeps it out of attributes. */
const secret = (name: string) => ({ name, secret: true });
/** A secret that is a link: it may start an `href`. */
const secretLink = (name: string) => ({ name, secret: true, url: true });
/** A link that is not a secret. */
const link = (name: string) => ({ name, url: true });

const FOOTER_ACCOUNT =
  "You're getting this because someone used {{ user.email }} to create a {{ appName }} account. If that wasn't you, you can ignore this email.";
const FOOTER_REQUEST =
  "You're getting this because someone asked for it on {{ appName }} with this address. If that wasn't you, you can ignore it; nothing changes.";
const FOOTER_SECURITY =
  "You're getting this because a security setting changed on your {{ appName }} account. We send these for every change, and you can't turn them off.";
const LINK_EXPIRY = 'This link works for {{ expiresIn }} minutes.';
const NOT_YOU = "If this wasn't you, open {{ appName }} and change your password in Settings › Security.";

export const NOKARU_EMAILS: NokaruEmailDefinition[] = [
  // Sign-up and access
  {
    name: 'verify-email',
    description: 'Sent at sign-up: confirms the address. Then the owner approves the account by hand.',
    variables: ['appName', 'user.email', secretLink('url'), 'expiresIn'],
    subject: 'Confirm your email for {{ appName }}',
    content: {
      kind: 'account',
      preheader: "One tap to confirm it's you.",
      heading: 'Confirm your email',
      intro: [
        'Hi there,',
        'Thanks for signing up. Tap the button to confirm that {{ user.email }} is yours.',
        "After that, the owner approves new accounts by hand, usually within a day. We'll email you when you're in.",
      ],
      action: { label: 'Confirm my email', url: '{{ url }}' },
      outro: [`${LINK_EXPIRY} If it runs out, sign in to {{ appName }} and we'll send a new one.`],
      footer: [FOOTER_ACCOUNT],
    },
  },
  {
    name: 'welcome',
    description: 'Sent once the email is confirmed. The account is still Pending, so it says what happens next.',
    variables: ['appName', 'user.name', 'user.email'],
    subject: "You're on the list for {{ appName }}",
    content: {
      kind: 'account',
      preheader: "Your email is confirmed. Here's what happens next.",
      heading: 'Thanks, your email is confirmed',
      intro: [
        'Hi {{ user.name }},',
        '{{ appName }} is a small app for the owner and a few friends, so each new account is approved by hand.',
        "That usually happens within a day. We'll send one more email when you can sign in and start logging.",
        "You don't need to do anything until then.",
      ],
      footer: [FOOTER_ACCOUNT],
    },
  },
  {
    name: 'approved',
    description: 'Sent once, when an administrator moves the account from Pending to Member.',
    variables: ['appName', 'user.name', 'user.email', link('appUrl')],
    subject: "You're in: your {{ appName }} account is ready",
    content: {
      kind: 'account',
      preheader: 'Sign in and set up your targets in a couple of minutes.',
      heading: 'Welcome to Nokaru!',
      intro: [
        'Hi {{ user.name }},',
        'Your account is approved. Sign in with {{ user.email }} and the app walks you through a short setup: your targets, units and the reminders you want.',
        'Log a meal or a weigh-in whenever you like; the app works out your trend over the weeks.',
      ],
      action: {
        label: 'Open Nokaru',
        url: '{{ appUrl }}',
        fallback: 'Button not working? Open the Nokaru app and sign in, or go to:',
      },
      footer: ["You're getting this because you signed up for {{ appName }} with {{ user.email }}."],
    },
  },

  // Signing in
  {
    name: 'reset-password',
    description: 'Gives a user a link to choose a new password.',
    variables: ['appName', 'user.email', secretLink('url'), 'expiresIn'],
    subject: 'Reset your {{ appName }} password',
    content: {
      kind: 'account',
      preheader: 'Choose a new password with the link inside.',
      heading: 'Choose a new password',
      intro: [
        'Hi there,',
        'Someone asked to reset the password for {{ user.email }}. If it was you, tap the button and choose a new one.',
        'Your current password keeps working until you do.',
      ],
      action: { label: 'Choose a new password', url: '{{ url }}' },
      outro: ['This link works for {{ expiresIn }} minutes and only once.'],
      footer: [FOOTER_REQUEST],
    },
  },
  {
    name: 'email-code',
    description:
      'A one-time code by email. The type (sign-in, email-verification, forget-password, change-email) is declared for an edited copy; the default fits every type.',
    variables: ['appName', 'email', secret('otp'), 'type', 'expiresIn'],
    subject: 'Your {{ appName }} code',
    content: {
      kind: 'code',
      preheader: 'Enter it in the app to continue.',
      heading: 'Your code',
      intro: ['Hi,', "Here's your {{ appName }} code for {{ email }}:"],
      code: '{{ otp }}',
      outro: [
        "Type it into the app. Don't share it with anyone; {{ appName }} never asks for it.",
        'It works for {{ expiresIn }} minutes.',
      ],
      footer: [FOOTER_REQUEST],
    },
  },

  // Changing your email
  {
    name: 'change-email-approve',
    description: 'Sent to the CURRENT address when a user asks to change their email: the link approves the change.',
    variables: ['appName', 'newEmailMasked', secretLink('url'), 'expiresIn'],
    subject: 'Approve your new email for {{ appName }}',
    content: {
      kind: 'account',
      preheader: 'Someone asked to move your account to a new address.',
      heading: 'Approve the email change',
      intro: [
        'Hi,',
        'Someone asked to change the email for your {{ appName }} account to {{ newEmailMasked }}.',
        "If it was you, tap the button. We'll then send a link to the new address to finish.",
      ],
      action: { label: 'Approve the change', url: '{{ url }}' },
      outro: [LINK_EXPIRY],
      footer: [
        "If you didn't ask for this, ignore this email; your email stays the same. You might also want to change your password in Settings › Security.",
      ],
    },
  },
  {
    name: 'change-email-confirm',
    description: 'Sent to the NEW address once the change is approved: the link confirms the address.',
    variables: ['appName', 'newEmail', secretLink('url'), 'expiresIn'],
    subject: 'Confirm your new email for {{ appName }}',
    content: {
      kind: 'account',
      preheader: 'One tap and this address is your sign-in.',
      heading: 'Confirm your new email',
      intro: [
        'Hi there,',
        "Tap the button to confirm that {{ newEmail }} is yours. After that, you'll use it to sign in to {{ appName }}.",
        'Your other devices will be signed out, so sign in again there with this address.',
      ],
      action: { label: 'Confirm my new email', url: '{{ url }}' },
      outro: [LINK_EXPIRY],
      footer: [
        "You're getting this because someone asked to use this address for a {{ appName }} account. If that wasn't you, you can ignore this email.",
      ],
    },
  },
  {
    name: 'email-changed',
    description: 'Sent to the OLD address once the email has changed. No link, by design.',
    variables: ['appName', 'newEmailMasked', 'changedAt'],
    subject: 'Your {{ appName }} email was changed',
    content: {
      kind: 'notice',
      preheader: 'Your account now uses a different address.',
      heading: 'Your email was changed',
      intro: [
        'Hi,',
        "On {{ changedAt }}, the email for your {{ appName }} account was changed to {{ newEmailMasked }}. You can't sign in with this address any more.",
        "If this was you, you don't need to do anything.",
      ],
      outro: ["If it wasn't, contact the {{ appName }} owner from this address, and they'll help you get the account back."],
      footer: [FOOTER_SECURITY],
    },
  },

  // Security notices: no name, no link
  {
    name: 'two-factor-enabled',
    description: 'Sent when a user turns two-step sign-in on.',
    variables: ['appName', 'changedAt', 'device'],
    subject: 'Two-step sign-in is on for {{ appName }}',
    content: {
      kind: 'notice',
      preheader: "You'll enter a code from your authenticator app when you sign in.",
      heading: 'Two-step sign-in is on',
      intro: [
        'Hi,',
        'On {{ changedAt }}, two-step sign-in was turned on from {{ device }}. From now on, signing in needs your password and a code from your authenticator app.',
        'Your other devices were signed out, and connected apps like Claude were disconnected. Sign in again there, and reconnect apps you use.',
        "Keep your backup codes somewhere safe. They're the way back in if you lose your phone.",
      ],
      outro: [NOT_YOU],
      footer: [FOOTER_SECURITY],
    },
  },
  {
    name: 'two-factor-disabled',
    description: 'Sent when a user turns two-step sign-in off.',
    variables: ['appName', 'changedAt', 'device'],
    subject: 'Two-step sign-in is off for {{ appName }}',
    content: {
      kind: 'notice',
      preheader: 'Signing in now needs only your password.',
      heading: 'Two-step sign-in is off',
      intro: [
        'Hi,',
        'On {{ changedAt }}, two-step sign-in was turned off from {{ device }}. Signing in now needs only your password, and your backup codes no longer work.',
      ],
      outro: [
        "If this wasn't you, open {{ appName }}, change your password and turn two-step sign-in back on in Settings › Security.",
      ],
      footer: [FOOTER_SECURITY],
    },
  },
  {
    name: 'backup-codes-regenerated',
    description: 'Sent when a user makes new backup codes; the old ones stop working.',
    variables: ['appName', 'changedAt', 'device'],
    subject: 'New backup codes for {{ appName }}',
    content: {
      kind: 'notice',
      preheader: 'Your old backup codes no longer work.',
      heading: 'You have new backup codes',
      intro: [
        'Hi,',
        "On {{ changedAt }}, new backup codes were made from {{ device }}. The old ones stopped working. The codes aren't in this email; they're only shown in the app, once.",
      ],
      outro: [NOT_YOU],
      footer: [FOOTER_SECURITY],
    },
  },
  {
    name: 'password-changed',
    description: 'Sent after a password change in Settings and after a reset. No link, by design.',
    variables: ['appName', 'changedAt'],
    subject: 'Your {{ appName }} password was changed',
    content: {
      kind: 'notice',
      preheader: 'Your other devices were signed out.',
      heading: 'Your password was changed',
      intro: [
        'Hi,',
        'On {{ changedAt }}, the password for your {{ appName }} account was changed. Your other devices were signed out, and connected apps like Claude were disconnected.',
        "If this was you, you don't need to do anything.",
      ],
      outro: ["If this wasn't you, open {{ appName }} and reset your password: choose Sign in, then “Forgot password”."],
      footer: [FOOTER_SECURITY],
    },
  },
];

/** What the email plugin's `templates.register(key, definition)` takes, for every Nokaru email. */
export const nokaruEmailTemplates = () =>
  NOKARU_EMAILS.map(({ name, description, variables, subject, content }) => ({
    key: templateKey(name),
    description,
    variables,
    defaults: { subject, html: emailHtml(content), text: emailText(content) },
  }));
