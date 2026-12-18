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
  // Settings › Daily targets › Protein (1.8, owner request): the same as Calories. PM wording, 2026-12-03
  'settings.protein.title': 'Protein target',
  'settings.protein.help': 'Set your own daily protein, from 20 to 400 g, or use the target Nokaru works out from your profile.',
  'settings.protein.field': 'Grams a day',
  'settings.protein.save': 'Save',
  'settings.protein.auto': "Use Nokaru's target",
  'settings.protein.saved': 'Protein target saved: {n} g.',
  // App copy, new for sign-off (settings audit 2026-12-17, D and E): Settings › Gym
  'gym.voice': 'Voice logging',
  'gym.voice.on': 'On with {app}',
  // A gym connector that's closing (QA 2 on #880)
  'gym.voice.until': 'On with {app} until {date}',
  'gym.voice.off': 'Off · give a connected app Gym write in Claude access',
  'gym.voice.unknown': 'See Claude access',
  'gym.activities': 'GPS distance',
  'gym.activities.sub': 'Remembered for each kind of workout',
  'gym.activities.firstTime': 'Turn it on from Move the first time, so Android can ask for your location.',
  // App copy, new for sign-off (settings audit 2026-12-17, §5): the new sub-pages
  'section.appearance': 'Appearance & units',
  // App copy, new for sign-off: Show both (preferences.md §3)
  'units.showBoth': 'Show both',
  'units.showBoth.sub': 'Adds the other system in brackets, like 45 lb (20.4 kg)',
  'section.appearance.sub': 'Theme and units',
  'section.checkin': 'Check-in & progress',
  'section.checkin.sub': 'Progress photos, bedtime and check-in cards',
  'appearance.theme': 'Theme',
  'checkin.photos': 'Progress photos',
  'checkin.photos.sub': 'Kept on this phone only',
  'checkin.on': 'On',
  'checkin.off': 'Off',
  'checkin.bedtime': 'Bedtime you aim for',
  'checkin.bedtime.sub': 'Shown on your check-in, kept on this phone',
  'checkin.bedtime.none': 'Not set',
  'checkin.bedtime.clear': 'Remove the bedtime',
  'checkin.cards': 'In your check-in',
  // App copy, new for sign-off (settings audit 2026-12-17, H and J): Reminders becomes Notifications
  'section.notifications': 'Notifications',
  'section.notifications.sub': 'Reminders and important notices',
  'notifications.notices': 'Important notices',
  'water.reminder.on': 'On',
  'water.reminder.off': 'Off',
  'water.reminder.where': 'Change it in Settings › Notifications',
  'notices.where': 'Alerts for these are in Settings › Notifications',
} as const;
