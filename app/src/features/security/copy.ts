/**
 * Settings › Security copy: the PM-approved security copy deck, verbatim (keys as in the deck).
 * User text never says "2FA", "TOTP", "MFA" or "session token".
 *
 * PM rulings applied:
 *  - `email.step1.body`: the contract gives no expiry for change-of-email links, so the deck's
 *    second sentence ("The link works for {minutes} minutes.") is dropped.
 *  - Lockout and rate limit are separate messages; a limit shows the real wait only when the
 *    server sends one (`limit.wait`), else `limit.later`.
 *
 * Keys marked "PM copy needed" are not in the deck: drafted in the deck's tone, listed in the
 * PR for the PM to approve or replace.
 */
export const securityCopy = {
  // Security home
  'security.title': 'Security',
  'security.sessions.row': "Where you're signed in",
  'security.email.row': 'Email',
  'security.password.row': 'Password',
  'security.twoStep.row': 'Two-step sign-in',
  'security.connectedApps.row': 'Connected apps',

  // Sessions
  'sessions.title': "Where you're signed in",
  'sessions.help': "These are the devices signed in to your account. Sign out any you don't recognise or no longer use.",
  'sessions.item.sub': 'Last active {time}',
  'sessions.item.current': 'This phone · active now',
  'sessions.item.unknownDevice': 'Unknown device',
  'sessions.signOut': 'Sign out',
  'sessions.signedOut': 'Signed out of {device}.',
  'sessions.signOutOthers': 'Sign out everywhere else',
  'sessions.signOutOthers.confirm.title': 'Sign out everywhere else?',
  'sessions.signOutOthers.confirm.body':
    'Every other device will be signed out. This phone stays signed in. Connected apps like Claude stay connected; manage them in Connected apps.',
  'sessions.signOutOthers.confirm.ok': 'Sign out others',
  'sessions.signOutOthers.confirm.cancel': 'Cancel',
  'sessions.signOutOthers.done': 'Signed out of {n} other devices.',
  'sessions.signOutOthers.doneOne': 'Signed out of 1 other device.',
  'sessions.none': "You're only signed in on this phone.",
  // PM copy needed: the confirm before signing out one other device (rule 4: say it first)
  'sessions.signOut.confirm.title': 'Sign out of {device}?',
  'sessions.signOut.confirm.body': 'That device will need to sign in again.',
  // PM copy needed: a list that can't load, and its retry
  'sessions.err.load': "Can't load where you're signed in right now.",
  'sessions.retry': 'Try again',

  // Change email
  'email.title': 'Change email',
  'email.current': 'Current email: {email}',
  'email.new.label': 'New email',
  'email.submit': 'Send approval email',
  'email.step1.title': 'Check your current inbox',
  // Deck: "… Open it to approve the change. The link works for {minutes} minutes." Expiry dropped (PM ruling 2).
  'email.step1.body': 'We sent a link to {current}. Open it to approve the change.',
  'email.step2.title': 'Now check your new inbox',
  'email.step2.body': 'We sent a link to {new}. Open it to confirm this address.',
  'email.done': 'Your email is now {new}. Use it next time you sign in.',
  // The deck's `password.done.othersSignedOut`, reused: step 3 ends every other session too
  'email.done.othersSignedOut': 'Your other devices were signed out.',
  'email.resend': 'Send it again',
  'email.err.same': "That's already your email.",
  'email.err.invalid': 'Check the email address and try again.',
  'email.err.expired': 'That link has expired. Start the change again from Settings › Security.',
  // PM copy needed: the email link screens before the tap (SEC-019: a link only navigates)
  'email.link.approve.title': 'Approve the email change',
  'email.link.approve.body': 'Tap the button to approve changing your email address.',
  'email.link.approve.button': 'Approve change',
  'email.link.confirm.title': 'Confirm your new email',
  'email.link.confirm.body': 'Tap the button to confirm your new email address.',
  'email.link.confirm.button': 'Confirm email',
  'email.link.working': 'One moment.',
  // PM copy needed: a change-of-email link opened while signed out, or for another account
  'email.link.signedOut.title': 'Sign in to finish',
  'email.link.signedOut.body': 'Sign in on this phone, then open the link again.',
  'email.link.otherAccount.title': 'This link is for another account',
  'email.link.otherAccount.body': 'Sign in to the account that asked for the change, then open the link again.',
  // PM copy needed: the button that leaves the link screen
  'email.link.done': 'Done',

  // Limits and general errors
  'limit.wait': "That's a lot of tries in a short time. Try again in {minutes} minutes.",
  'limit.later': "That's a lot of tries in a short time. Please try again later.",
  'security.err.offline': "Security changes need a connection. Try again when you're online.",
  'security.err.generic': 'Something went wrong on our side. Nothing was changed. Try again in a minute.',

  // Sign-in notes (the auth screens)
  'signin.emailCode.blocked': 'For your security, sign in with your password and authenticator code.',
  // PM copy needed: signed out because this session never passed the second step
  'signin.twoStepRequired': 'Sign in again with your password and authenticator code.',
} as const;

export type SecurityCopyKey = keyof typeof securityCopy;

export const sfmt = (key: SecurityCopyKey, vars: Record<string, string | number>): string =>
  securityCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? '' : String(vars[k])));

/** The keys drafted here (not in the deck), for the PR's "PM copy needed" list. */
export const PM_COPY_NEEDED: readonly SecurityCopyKey[] = [
  'sessions.signOut.confirm.title',
  'sessions.signOut.confirm.body',
  'sessions.err.load',
  'sessions.retry',
  'email.link.approve.title',
  'email.link.approve.body',
  'email.link.approve.button',
  'email.link.confirm.title',
  'email.link.confirm.body',
  'email.link.confirm.button',
  'email.link.working',
  'email.link.signedOut.title',
  'email.link.signedOut.body',
  'email.link.otherAccount.title',
  'email.link.otherAccount.body',
  'email.link.done',
  'signin.twoStepRequired',
];
