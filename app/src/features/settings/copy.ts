/**
 * Settings strings that are copy-reviewed keys. Most Settings labels are still inline in
 * SettingsHome.tsx; a key lives here once the PM has worded it.
 */
export const settingsCopy = {
  // Settings › Daily targets: a target change kept on the phone until the server has it
  // (the offline profile patch, follow-up 3). PM wording on #95; the check-in's
  // `checkin.savePending` reads the same.
  'settings.savePending': "Saved on this phone. It'll be sent when Nokaru can reach the server.",
  // Settings › Daily targets › Calories: the manual target (K6, A17). PM wording from copy-deck-checkin.md;
  // what was saved reads the check-in deck's `target.saved` / `target.clamped`.
  'settings.calories.title': 'Calorie target',
  'settings.calories.help': 'Set your own daily target, or go back to the one Nokaru works out from your profile.',
  'settings.calories.field': 'Calories a day',
  'settings.calories.save': 'Save',
  'settings.calories.auto': "Use Nokaru's target",
  // Settings › Daily targets › Protein (1.8, owner request): the same as Calories. Proposed wording, for PM review
  'settings.protein.title': 'Protein target',
  'settings.protein.help': 'Set your own daily protein, from 20 to 400 g, or go back to the one Nokaru works out from your profile.',
  'settings.protein.field': 'Grams a day',
  'settings.protein.save': 'Save',
  'settings.protein.auto': "Use Nokaru's target",
  'settings.protein.saved': 'Protein target saved: {n} g.',
} as const;
