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
 * Keys commented "App copy, PM-approved" are not in the deck: drafted in the deck's tone for this
 * PR and approved by the PM as written (2026-11-30).
 *
 * PR-B (two-step sign-in, backup codes, change password):
 *  - Keys marked PM_COPY_NEEDED are not in the deck: drafted in its tone, listed in PM_COPY_NEEDED
 *    below, waiting for the PM.
 *  - `password.done.appsDisconnected` is behind SHOW_APPS_DISCONNECTED (off) until MCP is deployed.
 *  - `{n}` in the password lines is the server's minimum (8, the contract's PASSWORD_TOO_WEAK).
 *  - Not used: `backup.left` and `signin.backup.used` (the server reports no count of codes left),
 *    `backup.save` (no file saving in this PR), `password.code.label`, `password.err.same` and
 *    `password.err.common` (change-password takes no code, and the server checks neither).
 */
export const securityCopy = {
  // Security home
  'security.title': 'Security',
  'security.sessions.row': "Where you're signed in",
  'security.email.row': 'Email',
  'security.password.row': 'Password',
  'security.twoStep.row': 'Two-step sign-in',
  'security.twoStep.row.on': 'On · authenticator app',
  'security.twoStep.row.off': 'Off',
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
  // App copy, PM-approved: the confirm before signing out one other device (rule 4: say it first)
  'sessions.signOut.confirm.title': 'Sign out of {device}?',
  'sessions.signOut.confirm.body': 'That device will need to sign in again.',
  // App copy, PM-approved: a list that can't load, and its retry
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
  // App copy, PM-approved: a short title; the deck's sentence is the body (it filled the cover as a title)
  'email.done.title': 'Email changed',
  'email.done': 'Your email is now {new}. Use it next time you sign in.',
  // The deck's `password.done.othersSignedOut`, reused: step 3 ends every other session too
  'email.done.othersSignedOut': 'Your other devices were signed out.',
  'email.resend': 'Send it again',
  'email.err.same': "That's already your email.",
  'email.err.invalid': 'Check the email address and try again.',
  'email.err.expired': 'That link has expired. Start the change again from Settings › Security.',
  // App copy, PM-approved: the email link screens before the tap (SEC-019: a link only navigates)
  'email.link.approve.title': 'Approve the email change',
  'email.link.approve.body': 'Tap the button to approve changing your email address.',
  'email.link.approve.button': 'Approve change',
  'email.link.confirm.title': 'Confirm your new email',
  'email.link.confirm.body': 'Tap the button to confirm your new email address.',
  'email.link.confirm.button': 'Confirm email',
  'email.link.working': 'One moment.',
  // App copy, PM-approved: a change-of-email link opened while signed out, or for another account
  'email.link.signedOut.title': 'Sign in to finish',
  'email.link.signedOut.body': 'Sign in on this phone, then open the link again.',
  'email.link.otherAccount.title': 'This link is for another account',
  'email.link.otherAccount.body': 'Sign in to the account that asked for the change, then open the link again.',
  // App copy, PM-approved: the button that leaves the link screen
  'email.link.done': 'Done',

  // Two-step sign-in: intro
  'twoStep.title': 'Two-step sign-in',
  'twoStep.intro':
    "Add a second step when you sign in: a 6-digit code from an authenticator app on your phone. Then your password alone isn't enough to get into your account.",
  'twoStep.intro.apps':
    'Any authenticator app works, such as Google Authenticator, Microsoft Authenticator or a password manager with codes.',
  'twoStep.start': 'Set up',
  // Set up
  'twoStep.password.title': 'Enter your password',
  'twoStep.password.body': "To keep your account safe, confirm it's you first.",
  'twoStep.password.label': 'Password',
  'twoStep.continue': 'Continue',
  'twoStep.add.title': 'Add Nokaru to your authenticator app',
  'twoStep.add.open': 'Open in authenticator app',
  'twoStep.add.manual.body': 'In your authenticator app, add an account and type this key:',
  'twoStep.add.copyKey': 'Copy key',
  // PM-approved (SEC-060): the copy is cleared from the clipboard about a minute later
  'twoStep.add.copied': "Copied. It's cleared from the clipboard in a minute.",
  // App copy, PM-approved: no app on this phone opened the otpauth link
  'twoStep.add.noApp': "No authenticator app on this phone opened the link. Type the key below into your app instead.",
  'twoStep.verify.title': 'Enter the code',
  'twoStep.verify.body': 'Type the 6-digit code your authenticator app shows for Nokaru.',
  'twoStep.verify.label': '6-digit code',
  'twoStep.verify.submit': 'Turn on',
  'twoStep.on': 'Two-step sign-in is on.',
  'twoStep.on.othersSignedOut': 'Your other devices were signed out. Sign in there again with your password and a code.',
  // Backup codes
  'backup.title': 'Your backup codes',
  'backup.body':
    "If you lose your phone, each of these codes lets you sign in once. They're shown only now, so save them somewhere safe, like a password manager.",
  'backup.copy': 'Copy codes',
  // PM-approved (SEC-060), as twoStep.add.copied
  'backup.copied': "Copied. It's cleared from the clipboard in a minute.",
  'backup.done': "I've saved them",
  'backup.regenerate': 'Get new backup codes',
  'backup.regenerate.body':
    'New codes replace the old ones, which stop working. Enter your password and a code from your authenticator app.',
  'backup.regenerate.submit': 'Get new codes',
  // App copy, PM-approved: after new codes, say again that the old ones stopped working (deck rule 4)
  'backup.regenerate.done': 'Your old backup codes no longer work.',
  // Sign-in code screen
  'signin.code.title': 'Enter your code',
  'signin.code.body': 'Open your authenticator app and type the 6-digit code for Nokaru.',
  'signin.code.label': '6-digit code',
  'signin.code.submit': 'Sign in',
  'signin.code.useBackup': 'Use a backup code',
  'signin.backup.title': 'Enter a backup code',
  'signin.backup.body': 'Each backup code works once.',
  'signin.backup.label': 'Backup code',
  'signin.backup.useApp': 'Use your authenticator app',
  'signin.code.wrong': "That code didn't work. Codes change every 30 seconds, so try the newest one.",
  'signin.backup.wrong': "That backup code didn't work. Check it, or use your authenticator app.",
  'signin.code.locked': 'Sign-in is paused for this account. Try again in 15 minutes.',
  'signin.code.locked.time': 'Sign-in is paused for this account. Try again at {time}.',
  // App copy, PM-approved: the 10-minute sign-in challenge expired (or its tries ran out): back to the password
  'signin.code.restart': 'That code has expired or had too many tries. Sign in again.',
  // Turn off
  'twoStep.off.button': 'Turn off two-step sign-in',
  'twoStep.off.confirm.title': 'Turn off two-step sign-in?',
  'twoStep.off.confirm.body':
    'Signing in will need only your password. Your backup codes will stop working. Enter your password and a code from your authenticator app to turn it off.',
  'twoStep.off.submit': 'Turn off',
  'twoStep.off.cancel': 'Keep it on',
  'twoStep.off.done': 'Two-step sign-in is off. You can turn it on again any time.',
  // The code field of turning off and of new backup codes (the deck's `password.code.label`)
  'twoStep.code.label': '6-digit code',

  // Change password
  'password.title': 'Change password',
  'password.current.label': 'Current password',
  'password.new.label': 'New password',
  'password.new.help': 'At least {n} characters. A few unrelated words is easy to remember and hard to guess.',
  'password.submit': 'Change password',
  'password.done': 'Password changed.',
  'password.done.othersSignedOut': 'Your other devices were signed out.',
  'password.done.appsDisconnected':
    'Connected apps like Claude were disconnected. Connect them again in Connected apps if you want to.',
  'password.err.current': "That password didn't match. Try again.",
  'password.err.short': 'Use at least {n} characters.',
  // App copy (not in the deck): the existing sign-up line for the server's 128-character maximum
  'password.err.long': 'Use 128 characters or fewer.',

  // Limits and general errors
  'limit.wait': "That's a lot of tries in a short time. Try again in {minutes} minutes.",
  'limit.later': "That's a lot of tries in a short time. Please try again later.",
  'security.err.offline': "Security changes need a connection. Try again when you're online.",
  'security.err.generic': 'Something went wrong on our side. Nothing was changed. Try again in a minute.',
  // The contract's wording for an email-send limit (429 TOO_MANY_REQUESTS), PM-approved
  'limit.emails': 'Too many emails for now. Try again later.',

  // Sign-in notes (the auth screens)
  'signin.emailCode.blocked': 'For your security, sign in with your password and authenticator code.',
  // App copy, PM-approved: signed out because this session never passed the second step
  'signin.twoStepRequired': 'Sign in again with your password and authenticator code.',
} as const;

/** Strings drafted that the deck lacks and still waiting for the PM: none (all three were approved). */
export const PM_COPY_NEEDED: readonly SecurityCopyKey[] = [];

/**
 * `password.done.appsDisconnected`: off until MCP is deployed (PM ruling). The server's answer
 * doesn't say whether grants were revoked, so a flag it is.
 */
export const SHOW_APPS_DISCONNECTED = false;

export type SecurityCopyKey = keyof typeof securityCopy;

export const sfmt = (key: SecurityCopyKey, vars: Record<string, string | number>): string =>
  securityCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? '' : String(vars[k])));

