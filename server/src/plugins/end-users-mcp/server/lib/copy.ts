/**
 * Every string the authorize pages show, by i18n key (plan D3, research memo 23). The text is
 * memo 23's **Draft A**, which the owner chose (2026-11-29). An app overrides any key in config
 * (`copy`) without touching code. `{name}` placeholders are filled, then the whole
 * string is HTML-escaped by the page.
 */
export const COPY = {
  // The consent screen (Draft A; the write part only when the client asks for the write scope)
  'consent.title': 'Let {client} use your {resource} data?',
  'consent.read': '{client} will be able to read your food log, calories and protein, weight and trend, gym sessions, steps and targets, so you can ask it about your progress. It can’t change anything.',
  'consent.calledItself': 'It calls itself “{name}”.',
  'consent.unverified': 'It calls itself “{name}” (not verified).',
  'consent.redirect': 'Access is sent back to {redirectHost}.',
  'consent.loopbackWarning': 'Any app on this computer could receive this access.',
  'consent.destination': 'This goes to your own Claude account at Anthropic. Anthropic’s terms and your Claude settings apply there, and {resource} can’t delete what Claude has already seen.',
  'consent.noSale': '{resource} never sells your data or uses it for ads.',
  'consent.withdraw': 'You can turn this off any time in {resource} › Settings › Claude access, or by removing the connector in Claude.',
  'consent.healthConnect.label': 'Include Health Connect data',
  'consent.healthConnect.disclosure': 'Steps and workouts that {resource} reads from Health Connect will also be available to Claude in your Claude account. Off unless you tick it.',
  'consent.allow': 'Allow',
  // mcp-one-connector.md §2: the plain connect, wording draft-G-one-connector-2026-12-07
  'consent.plain.title': 'Connect Claude to {resource}',
  'consent.plain.settings': 'What Claude can see and change is set in the {resource} app, at Settings › Claude access. You can change it any time, with no reconnect.',
  'consent.plain.starts': 'Claude starts able to read your meals, weights, days off, gym (gyms, gym sessions, workouts and your push-up surface), check-ins, steps, water, targets and recipes, and to change nothing.',
  'consent.plain.healthConnect': 'Steps and workouts can come from Health Connect, but Health Connect numbers (heart rate, calories, distances, and workouts imported from it) stay off until you turn on the Health Connect toggle in the app.',
  // Per-area consent (M7a): the "Read only" preset and Advanced
  'consent.areasLead': 'Read only shares: {areas}. It can’t change anything.',
  'consent.allowReadOnly': 'Allow (read only)',
  'consent.advanced': 'Advanced: choose for each area',
  'consent.allowChoices': 'Allow my choices',
  'consent.level.none': 'Don’t share',
  'consent.level.read': 'Read',
  'consent.level.write': 'Read and write',
  // M7b (mcp-write.md §7): shown with the write choices, which only the write scope offers
  'consent.write': 'With write, {client} can log meals, weigh-ins, water and days off, add recipes, and change or delete meals and your own recipes. It can’t change your weights, water, days off or targets, or the recipe library. You can see and undo every change in {resource}.',
  // An area's own write line (ConsentArea.writeLine), listed after the write wording when write is offered
  'consent.writeAlso': 'With write, {client} can also:',
  'consent.allowReadWrite': 'Allow (read & write)',
  // The gym connector (mcp-live-gym.md §7): its own screen, which names it and says what it can and can't do
  'consent.gym.title': 'Let {client} connect to {resource}?',
  'consent.gym.name': '{resource}: log sets by voice during a workout.',
  'consent.gym.can': 'It can see the workout you have open now (whether you’re working out, the exercise and set), and log sets in it, move a lift to later, or undo the last set it logged.',
  'consent.gym.cannot': 'It can’t see or change anything else: meals, weights, health data or your account.',
  'consent.gym.allowWrite': 'Allow (log sets)',
  'consent.gym.allowRead': 'Allow (see only)',
  'consent.deny': 'Don’t allow',
  'consent.privacyPolicy': 'Consumer health privacy policy',
  // Sign-in
  'signIn.title': 'Sign in to {resource}',
  'signIn.lead': 'Sign in to choose what to share.',
  'signIn.email': 'Email',
  'signIn.password': 'Password',
  'signIn.submit': 'Sign in',
  'signIn.missing': 'Enter your email and password.',
  'signIn.badCredentials': 'Email or password is incorrect.',
  'signIn.secondFactor': 'Two-step sign-in is on for this account. Sign in again with your password, then your code.',
  'signIn.tooMany': 'Too many sign-in attempts. Wait a minute, then try again.',
  // Other pages
  'pending.title': 'Your account is waiting for approval',
  'pending.body': 'Once {resource} approves your account, you can connect apps to it.',
  'twoFactor.title': 'Enter your sign-in code',
  'twoFactor.lead': 'Two-step sign-in is on for this account. Enter the 6-digit code from your authenticator app.',
  'twoFactor.code': 'Code',
  'twoFactor.useBackup': 'Use a backup code instead',
  'twoFactor.backupLead': 'Enter one of your backup codes. Each one works once.',
  'twoFactor.backupCode': 'Backup code',
  'twoFactor.submit': 'Continue',
  'twoFactor.bad': 'That code didn’t work. Try again, or sign in again.',
  'error.title': 'This app can’t connect',
  'error.close': 'You can close this window.',
  'error.unknownClient': 'This app isn’t recognised.',
  'error.unregisteredRedirect': 'This app asked to send access to an address it didn’t register.',
  'error.tooLong': 'The request is too long.',
  'error.formExpired': 'This form expired. Go back to the app and try again.',
} as const;

export type CopyKey = keyof typeof COPY;

/** The version of the wording a consent was given with, stored on the grant (memo 23: log it). */
export const CONSENT_WORDING_VERSION = 'draft-A-2026-11-29';
/**
 * The wording version of the per-area consent screen. `draft-E` (the 1.8 cut): water and recipes can
 * be written, and the write wording names both. `draft-C`: a Recipes row (mcp-recipes.md §1).
 * `draft-B` (v1.4.0): the app's gym area names activities ("workouts (gym sessions, activities) and
 * gyms"); `draft-A-areas-2026-12-01` was M7a's. The app's ACTIVITY_CONSENT_VERSIONS lists each one
 * that names activities (a test checks this one is there).
 */
export const CONSENT_AREAS_WORDING_VERSION = 'draft-E-areas-2026-12-05';
/**
 * The wording version of a per-area consent that granted a `write` level. `draft-E`: the write
 * wording names water (`log_water`) and recipes (mcp-recipes.md §4) together. Never served:
 * `draft-D-areas-write-2026-12-05` (recipes only) and `draft-C-areas-write-2026-12-03` (water only).
 * `draft-C-…-12-04` added the Recipes row, `draft-B-…-12-01` was before it, and
 * `draft-A-areas-write-2026-12-01` was M7b's.
 */
export const CONSENT_WRITE_WORDING_VERSION = 'draft-E-areas-write-2026-12-05';

/**
 * The wording version of the gym connector's consent (mcp-live-gym.md §7): the only screen that names
 * the workout open now and logging sets, so only its grants read the live types (the app's
 * CONSENT_GATED_UIDS) and no existing grant widens.
 */
export const CONSENT_GYM_WORDING_VERSION = 'draft-C-gym-voice-2026-12-02';

/** A translator over the defaults and the app's overrides. */
export const translator =
  (overrides: Partial<Record<string, string>> = {}) =>
  (key: CopyKey, vars: Record<string, string> = {}): string =>
    (overrides[key] ?? COPY[key]).replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? vars[name] : whole));
