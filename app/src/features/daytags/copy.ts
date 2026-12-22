/**
 * Day tags copy (P15; health-copy.md): plain, descriptive, never a judgement or a cause claimed
 * about the user. "Short night", not "poor sleep" (avoid list); "Sore" as in "Sore today".
 */
import type { DayTag } from './tags';

export const tagLabel: Record<DayTag, string> = {
  creatine: 'Creatine started',
  period: 'Period',
  travel: 'Travel',
  saltyMeal: 'Salty or big meal',
  newMedicine: 'New medicine',
  lateMeal: 'Late meal',
  alcohol: 'Alcohol',
  shortNight: 'Short night',
  sore: 'Sore',
};

/** Why a water-shift tag held the offer: the check-in line's middle, after "You tagged X on D." */
export const holdWhy: Partial<Record<DayTag, string>> = {
  creatine: 'Creatine often adds some water weight for a few weeks',
  newMedicine: 'Some medicines change water weight for a while',
  period: 'Weight often runs a little higher around a period',
  travel: 'Travel often moves the scale for a few days',
  saltyMeal: 'A salty or big meal often adds water weight for a day or two',
};

export const dayTagsCopy = {
  button: 'Tag today',
  'button.hint': 'Opens day tags: things that can explain a change on the scale',
  'sheet.title': 'Tag a day',
  'sheet.today': 'Today',
  'sheet.yesterday': 'Yesterday',
  'group.shift': 'Can shift the scale',
  'group.other': 'Other',
  'sheet.note': "Optional. Tags stay with the day. Period stays on this phone only.",
  'sheet.done': 'Done',
  'line.tagged': 'Tagged: {tags}',
  'checkin.line': 'You tagged {tag} on {date}. {why}, so Nokaru isn’t suggesting a change this week.',
  'checkin.how': 'How this works',
  'how.title': 'Day tags and your check-in',
  'how.body1': 'Some things move the scale with water, not fat: starting creatine, a period, travel, a salty or big meal, or a new medicine.',
  'how.body2': 'When you tag one of these, the weekly check-in holds its suggestion to eat less or move more: 4 weeks after creatine or a new medicine, and a week after the others. Safety messages still show.',
  'how.body3': 'Other tags (late meal, alcohol, short night, sore) are just notes on the day. Nokaru never scores them.',
} as const;

export const fillTags = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);
