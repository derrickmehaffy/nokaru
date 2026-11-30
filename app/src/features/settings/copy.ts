/**
 * Settings strings that are copy-reviewed keys. Most Settings labels are still inline in
 * SettingsHome.tsx; a key lives here once the PM has worded it.
 */
export const settingsCopy = {
  // Settings › Daily targets: a target change kept on the phone until the server has it
  // (the offline profile patch, follow-up 3). PM wording on #95; the check-in's
  // `checkin.savePending` reads the same.
  'settings.savePending': "Saved on this phone. It'll be sent when Nokaru can reach the server.",
} as const;
