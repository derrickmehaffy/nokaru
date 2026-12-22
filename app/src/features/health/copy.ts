/**
 * Health Connect and steps strings, from the PM's copy deck (docs/research/library/
 * copy-deck-health.md, read-only outside the app). Sources, per key:
 * - "deck": the deck's text, verbatim (its "new", "kept" and "mockup" rows);
 * - "PM": a PM ruling that replaces the deck's row (`health.connect.privacy`).
 * Today's baseline caption is the check-in deck's `steps.baseline` (checkin/copy.ts).
 * `{x}` marks a variable; fill it with hfmt().
 */
export const healthCopy = {
  // Scale weigh-ins (backlog P3, docs/superpowers/specs/2026-12-02-hc-weigh-ins-design.md; App 2)
  'health.weight.title': 'Weight from your scale',
  'health.weight.why': 'Weigh-ins a smart scale saves to Health Connect come in on their own. Ones you type still count, and never twice.',
  'health.weight.from': 'Weight from: {app}',
  'health.weight.fromNone': 'Weight from: the first app that saves a weigh-in',
  'health.weight.denied': "Nokaru can't read your weight yet. Allow it in Health Connect.",
  // QA 2 on #426: access revoked in Health Connect after turning it on
  'health.weight.revoked': "Weight access was turned off in Health Connect, so Weight from your scale is off. Weigh-ins already here stay.",
  'health.weight.via': 'via Health Connect',
  'health.weight.pick': 'Weigh-ins come from',
  'health.weight.isYou': 'Is this you?',
  'health.weight.isYouBody': "This weigh-in is far from your trend. If someone else used the scale, it won't be saved.",
  'health.weight.isYouRow': '{weight} at {time}',
  'health.weight.yes': "Yes, it's me",
  'health.weight.no': 'No',
  'health.weight.on': 'On',
  'health.weight.off': 'Off',
  // Sleep nights (P7, docs/superpowers/specs/2026-12-02-sleep-app-design.md; App 2). No scores,
  // colours or "debt" anywhere (Brief 2 §7)
  'health.sleep.title': 'Sleep from your watch',
  'health.sleep.why': 'How long you slept each night, as your watch or ring saves it to Health Connect. Read when the app is open.',
  'health.sleep.from': 'Sleep from: {app}',
  'health.sleep.fromAuto': "Sleep from: Health Connect's choice",
  'health.sleep.auto': "Health Connect's choice",
  'health.sleep.pick': 'Nights come from',
  'health.sleep.denied': "Nokaru can't read your sleep yet. Allow it in Health Connect.",
  'health.recovery.title': 'Recovery hint',
  'health.recovery.why': 'On gym days, a quiet line when your overnight heart rate is above your usual or your HRV is below it. Read from Health Connect when the app is open; it stays on this phone.',
  'health.recovery.learning': 'Learning your usual: {n} of 14 nights.',
  'health.recovery.noData': "No resting heart rate or HRV from your apps yet. Some apps don't share them with Health Connect (Samsung Health, for one); a Zepp, Garmin, WHOOP or Oura app can. The hint starts when one arrives.",
  'health.recovery.ready': 'Comparing each night with your usual from {app}.',
  'health.recovery.denied': "Nokaru can't read your resting heart rate or HRV yet. Allow either one in Health Connect.",
  'health.recovery.revoked': 'Resting heart rate and HRV access were turned off in Health Connect, so the recovery hint is off.',
  'health.sleep.revoked': 'Sleep access was turned off in Health Connect, so Sleep from your watch is off. Nights already here stay.',
  // Gym sessions to Health Connect (docs/contracts/gym.md, #168; App 1 draft, not from the deck:
  // the PM confirms on the PR). Says what leaves Nokaru and that other apps can read it (contract)
  'health.gymWrite.title': 'Save gym sessions to Health Connect',
  'health.gymWrite.why': "Each gym session you start on this phone after turning this on is added as strength training: when it started and ended, nothing else. Apps you allow in Health Connect can see it.",
  'health.gymWrite.off': 'Turning this off stops adding sessions. Ones already added stay in Health Connect.',
  'health.gymWrite.denied': "Nokaru can't add workouts to Health Connect yet. Allow it in Health Connect.",
  // #957: weigh-ins and water to Health Connect, each with its own switch, off by default
  'health.weightWrite.title': 'Save weigh-ins to Health Connect',
  'health.weightWrite.why': "Each weigh-in you log on this phone after turning this on is added: its weight and time, nothing else. A scale's own weigh-ins aren't added again. Apps you allow in Health Connect can see them.",
  'health.weightWrite.off': 'Turning this off stops adding weigh-ins. Ones already added stay in Health Connect.',
  'health.weightWrite.denied': "Nokaru can't add weigh-ins to Health Connect yet. Allow it in Health Connect.",
  'health.weightWrite.revoked': 'Adding weigh-ins was turned off in Health Connect, so this is off. Ones already added stay there.',
  'health.waterWrite.title': 'Save water to Health Connect',
  'health.waterWrite.why': 'Each drink you log on this phone after turning this on is added: its amount and time, nothing else. Apps you allow in Health Connect can see them.',
  'health.waterWrite.off': 'Turning this off stops adding drinks. Ones already added stay in Health Connect.',
  'health.waterWrite.denied': "Nokaru can't add water to Health Connect yet. Allow it in Health Connect.",
  'health.waterWrite.revoked': 'Adding water was turned off in Health Connect, so this is off. Ones already added stay there.',
  'health.gymWrite.revoked': 'Adding workouts was turned off in Health Connect, so this is off. Sessions already added stay there.',
  // Connect: Nokaru writes only with the setting above on
  'health.connect.write': 'Nokaru adds nothing to Health Connect unless you turn on Save gym sessions, Save weigh-ins or Save water in Settings › Health Connect.',
  // Connect (Setup3-cover, Settings)
  // deck (kept: this phase reads steps only)
  'health.connect.title': 'Bring in your steps',
  // deck
  'health.connect.body': "Samsung Health already counts them. Health Connect lets this app read them, so you don't type anything.",
  // deck
  'health.connect.read.steps': 'Steps',
  // deck
  'health.connect.read.steps.why': 'Your daily total, phone and watch combined',
  // PM approved (#298; HC research #293, best-practices §11): on Android 14+, granting step
  // access can turn on the phone's own step counting in Health Connect
  'health.connect.read.steps.counting': "Allowing this may also turn on your phone's own step counting.",
  // PM ruling (PR 17), replacing the deck's mockup line: true whoever runs the server
  'health.connect.privacy': "Steps are saved to your Nokaru account. They're never sold or used for ads, and never sent to Google or Samsung.",
  // deck (the PM kept "Connect Health Connect")
  'health.connect.cta': 'Connect Health Connect',
  // deck
  'health.connect.skip': 'Skip for now. You can type entries yourself.',
  // deck
  'health.connect.denied': "Nokaru can't read your steps yet. You can connect any time in Settings › Health Connect.",
  // deck
  'health.unavailable': "Health Connect isn't on this phone yet. Get it from the Play Store to bring in your steps.",
  // deck
  'health.unavailable.cta': 'Open Play Store',
  // deck
  'health.needsUpdate': 'Health Connect needs an update first. Then Nokaru can read your steps.',
  // deck (kept)
  'health.needsUpdate.cta': 'Update Health Connect',
  // Samsung Health first (spec §8.1 step 3). deck
  'health.priority.title': 'Count your steps once',
  // deck (worded loosely on purpose: the menu names differ between Android versions)
  'health.priority.body':
    "In Health Connect, open the app priority for Steps and move Samsung Health to the top. Then steps from your phone and watch aren't counted twice.",
  // deck (kept)
  'health.priority.open': 'Open Health Connect',
  // deck (kept)
  'health.priority.done': 'Done',
  // Settings (Settings-cover / Settings-inner)
  // deck
  'health.title': 'Health Connect',
  // deck
  'health.connected': 'Connected · synced {time}',
  // deck (kept)
  'health.connected.never': 'Connected · not synced yet',
  // deck (kept)
  'health.notConnected': 'Not connected',
  // deck
  'health.revoked': "Steps permission is off, so new steps won't come in. Days already saved stay.",
  // deck (the Settings row while permission is off)
  'health.revoked.short': 'Permission off',
  // deck (the button's label is "Sync", its accessible name "Sync now")
  'health.sync': 'Sync',
  'health.syncNow': 'Sync now',
  // deck
  'health.reading': 'Reading',
  // deck
  'health.manage': 'Manage permissions in Health Connect',
  // Today's steps chip
  // deck (Main: "4,812" over "of 6,900")
  'steps.chip.of': 'of {n}',
  // deck
  'steps.chip.sub': 'steps',
  // Not connected: said on the chip too, not only to screen readers (UX deep dive #6); a tap connects
  'steps.chip.notConnected': 'Not connected',
  // Spoken only (screen readers), never a bare "—". deck (kept)
  'steps.spoken.notConnected': 'not connected',
  // deck (kept)
  'steps.spoken.none': 'no steps yet',
  // The Health Connect screen's tile, spoken as "Steps today: …". deck (kept)
  'health.stepsToday': 'Steps today',
  // deck (from the ruling): the device and profile zones differ
  'steps.tz': "Steps use this phone's time zone",
} as const;

export type HealthCopyKey = keyof typeof healthCopy;

/** Fills `{name}` variables. */
export function hfmt(key: HealthCopyKey, vars: Record<string, string | number> = {}): string {
  return healthCopy[key].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
