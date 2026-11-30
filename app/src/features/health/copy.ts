/**
 * Health Connect and steps strings. Sources, per key:
 * - "mockup": the Setup3-cover / Settings mockups' text, verbatim (not yet a copy-deck key);
 * - "ruling": the PM's daily-steps ruling (constraints.md);
 * - "PM copy needed": no source; a calm placeholder until the PM signs it off.
 * Today's baseline caption is the deck's `steps.baseline` (checkin/copy.ts).
 * `{x}` marks a variable; fill it with hfmt().
 */
export const healthCopy = {
  // Connect (Setup3-cover)
  // PM copy needed: the mockup's "Bring in your steps and workouts" (this phase reads steps only)
  'health.connect.title': 'Bring in your steps',
  // mockup
  'health.connect.body': 'Samsung Health already counts them. Health Connect lets this app read them, so you don’t type anything.',
  // mockup
  'health.connect.read.steps': 'Steps',
  // mockup
  'health.connect.read.steps.why': 'Your daily total, phone and watch combined',
  // mockup, first sentence only (the write-back sentence is a later phase)
  'health.connect.privacy': 'It goes to your own server only, never to us, Google or Samsung.',
  // mockup
  'health.connect.cta': 'Connect Health Connect',
  // mockup
  'health.connect.skip': 'Skip for now. You can type entries yourself.',
  // PM copy needed
  'health.connect.denied': "Nokaru didn't get permission to read steps. You can try again any time.",
  // PM copy needed
  'health.unavailable': "Health Connect isn't on this phone. Get it from the Play Store to bring in your steps.",
  // PM copy needed
  'health.unavailable.cta': 'Open the Play Store',
  // PM copy needed
  'health.needsUpdate': 'Health Connect needs an update before Nokaru can read your steps.',
  // PM copy needed
  'health.needsUpdate.cta': 'Update Health Connect',
  // Samsung Health first (spec §8.1 step 3). PM copy needed
  'health.priority.title': 'Put Samsung Health first',
  // PM copy needed
  'health.priority.body':
    'In Health Connect, open App priority, then Steps, and move Samsung Health to the top. Then your phone and watch steps are counted once.',
  // PM copy needed
  'health.priority.open': 'Open Health Connect',
  // PM copy needed
  'health.priority.done': 'Done',
  // Settings (Settings-cover / Settings-inner)
  // mockup
  'health.title': 'Health Connect',
  // mockup
  'health.connected': 'Connected · synced {time}',
  // PM copy needed
  'health.connected.never': 'Connected · not synced yet',
  // PM copy needed
  'health.notConnected': 'Not connected',
  // PM copy needed
  'health.revoked': 'Permission is off. Your saved days are kept.',
  // PM copy needed (the Settings row while permission is off)
  'health.revoked.short': 'Permission is off',
  // mockup (the button's label is "Sync", its accessible name "Sync now")
  'health.sync': 'Sync',
  'health.syncNow': 'Sync now',
  // mockup
  'health.reading': 'Reading',
  // mockup
  'health.manage': 'Manage permissions in Health Connect',
  // Today's steps chip
  // mockup (Main: "4,812" over "of 6,900")
  'steps.chip.of': 'of {n}',
  // existing Today chip sub
  'steps.chip.sub': 'steps',
  // Spoken only (screen readers), never a bare "—". PM copy needed
  'steps.spoken.notConnected': 'not connected',
  // PM copy needed
  'steps.spoken.none': 'no steps yet',
  // The Health Connect screen's tile, spoken as "Steps today: …". PM copy needed
  'health.stepsToday': 'Steps today',
  // ruling: the device and profile zones differ
  'steps.tz': "Steps use this phone's time zone",
} as const;

export type HealthCopyKey = keyof typeof healthCopy;

/** Fills `{name}` variables. */
export function hfmt(key: HealthCopyKey, vars: Record<string, string | number> = {}): string {
  return healthCopy[key].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
