/** Reminder copy (Setup5 and Settings mockups). Gentle: no streaks, no guilt. */
export const reminderCopy = {
  'section.title': 'Reminders',
  'evening.title': 'Evening check',
  'evening.sub': 'Only if nothing is logged yet today.',
  'evening.row': '{time} · only if nothing is logged',
  'evening.preview': 'Anything to log today?',
  'checkin.title': 'Monday check-in',
  'checkin.sub': 'Lets you know your weekly summary is ready.',
  'checkin.row': 'Mon · {time}',
  'checkin.preview': 'Your week is ready to look at.',
  'time.label': 'Time',
  'time.change': 'Change the time for {name}',
  'denied': 'Notifications are off for Nokaru in Android settings.',
  'tz': 'Times are in this phone’s time zone.',
  'setup.title': 'Want a nudge?',
  'setup.sub': 'Both are off unless you turn them on. Neither one nags or counts streaks.',
  'channel.name': 'Reminders',
  // Water (owner request): no amounts or health values in the notification
  'water.title': 'Water reminder',
  // "Around": Android sends it inexactly (to save battery), so it can come up to an hour late (QA 2)
  'water.row': 'Around every 2 hours, {from} to {to} · skipped if you just had some',
  'water.backwards': 'End must be after start.',
  'water.preview': 'Time for some water?',
  'water.from': 'From',
  'water.to': 'To',
} as const;

export const rfmt = (key: keyof typeof reminderCopy, vars: Record<string, string>): string =>
  reminderCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
