/**
 * Reminder copy (Setup5 and Settings mockups; the reminder budget, #495). Gentle: no streaks, no
 * guilt, and never a health value in a notification (health-copy.md §7): neutral questions only.
 */
import type { PushKind, WindowKey } from './prefs';

export const reminderCopy = {
  'section.title': 'Reminders',
  'budget.note': 'At most 3 reminders a day, one in each window. Ones due in the same window come together.',
  'evening.title': 'Evening check',
  'evening.sub': 'Only if nothing is logged yet today.',
  'evening.row': 'Evening · only if nothing is logged',
  'evening.preview': 'Anything to log today?',
  'checkin.title': 'Monday check-in',
  'checkin.sub': 'Lets you know your weekly summary is ready.',
  'checkin.row': 'Mondays · {window}',
  'checkin.preview': 'Your week is ready to look at.',
  'weighIn.title': 'Weigh-in',
  'weighIn.row': 'Morning · skipped if you’ve weighed in today',
  'weighIn.preview': 'Ready to weigh in?',
  'gym.title': 'Gym day',
  'gym.row': '{days} · {window} · skipped once you’ve trained',
  'gym.preview': 'Today’s workout is ready.',
  'waist.title': 'Waist in the check-in',
  'waist.row': 'Every other Monday, inside the check-in (never its own notification)',
  'photos.title': 'Progress photos in the check-in',
  'photos.row': 'Once a month, inside the check-in (never its own notification)',
  'windows.title': 'When reminders come',
  'window.morning': 'Morning',
  'window.afternoon': 'Afternoon',
  'window.evening': 'Evening',
  'window.change': 'Change the {window} reminder time, now {time}',
  'window.pick': 'Window',
  'days.pick': 'Days',
  'quiet.title': 'Quiet hours',
  'quiet.row': 'No reminders from {from} to {to}',
  'quiet.window': 'In quiet hours: nothing comes then',
  'quiet.affected': 'The {window} time is in quiet hours, so {names} won’t come. Change the time or the quiet hours.',
  'quiet.from': 'Quiet from',
  'quiet.to': 'Quiet until',
  'time.label': 'Time',
  'denied': 'Notifications are off for Nokaru in Android settings.',
  'tz': 'Times are in this phone’s time zone.',
  'setup.title': 'Want a nudge?',
  'setup.sub': 'Both are off unless you turn them on. Neither one nags or counts streaks.',
  // Android notification channels, one per kind (#495 §3 rule 6): each can be silenced on its own
  'channel.evening': 'Evening check',
  'channel.checkin': 'Weekly check-in',
  'channel.water': 'Water',
  'channel.weighIn': 'Weigh-in',
  'channel.gym': 'Gym day',
  // Water (owner request): no amounts or health values in the notification
  'water.title': 'Water reminder',
  // "Around": Android sends it inexactly (to save battery), so it can come up to an hour late (QA 2)
  'water.row': 'Around {windows} · skipped if you just had some',
  'water.windows': 'Windows',
  'water.preview': 'Time for some water?',
  // The calm-cadence offer (#495 §3 rule 8): never turns anything off by itself
  'offer.title': 'Fewer {kind} reminders?',
  'offer.body': 'The last few came and went. You can keep them, have fewer, or turn them off.',
  'offer.keep': 'Keep them',
  'offer.fewer': 'One a day',
  'offer.off': 'Turn them off',
} as const;

export const rfmt = (key: keyof typeof reminderCopy, vars: Record<string, string>): string =>
  reminderCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');

export const windowName = (w: WindowKey) => reminderCopy[`window.${w}`];

/** The kind's name in the offer ("Fewer water reminders?"). */
export const KIND_NAME: Record<PushKind, string> = { evening: 'evening check', checkin: 'check-in', water: 'water', weighIn: 'weigh-in', gym: 'gym day' };

/** What each kind adds to a combined reminder ("Time for some water and to weigh in?"). */
const PART: Record<PushKind, string> = {
  checkin: 'your weekly check-in',
  evening: 'a quick log',
  weighIn: 'a weigh-in',
  gym: 'today’s workout',
  water: 'some water',
};

/** The one notification for a window: a single kind's own words, or one question for several. */
export function reminderTitle(kinds: readonly PushKind[]): string {
  if (kinds.length === 1) return reminderCopy[`${kinds[0]}.preview`];
  const parts = kinds.map((k) => PART[k]);
  const list = parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Time for ${list}?`;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "Mon, Wed, Fri" for [1, 3, 5]. */
export const daysLabel = (days: readonly number[]) => [...days].sort().map((d) => DAY_NAMES[d]).join(', ');
export { DAY_NAMES };
