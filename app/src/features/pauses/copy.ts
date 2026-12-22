/**
 * Planned breaks (pauses.md, #981). App copy, new for sign-off: neutral, never "missed", never why.
 */
import { MAX_OPEN_PAUSES, PAUSE_BACKDATE_DAYS, PAUSE_MAX_DAYS } from '@nokaru/shared';

import type { PauseProblem } from './data';

/** "4 weeks" from 28 days, "10 days" otherwise. */
const daysWords = (n: number) => (n % 7 === 0 ? `${n / 7} ${n === 7 ? 'week' : 'weeks'}` : `${n} days`);

export const PAUSES_COPY = {
  title: 'Planned breaks',
  row: 'Planned breaks',
  rowSub: 'Travel, illness, a holiday: nothing asks while you’re away',
  intro: 'During a break, Nokaru doesn’t remind you, the check-in suggests nothing, and those days don’t count in your weekly numbers.',
  plan: 'Plan a break',
  none: 'No breaks planned.',
  now: 'On a break now',
  ahead: 'Coming up',
  over: 'Earlier breaks',
  starts: 'Starts',
  ends: 'Ends',
  dayEarlier: 'A day earlier',
  dayLater: 'A day later',
  length: (n: number) => (n === 1 ? '1 day' : `${n} days`),
  lengths: [
    { days: 3, label: '3 days' },
    { days: 7, label: '1 week' },
    { days: 14, label: '2 weeks' },
    { days: 28, label: '4 weeks' },
  ],
  save: 'Plan this break',
  cancel: 'Cancel',
  endToday: 'End it today',
  remove: 'Remove',
  removed: 'Break removed',
  ended: 'Break ends today',
  planned: 'Break planned',
  range: (from: string, to: string) => `${from} – ${to}`,
  failed: 'That didn’t save. Try again.',
} as const;

export const PROBLEM_COPY: Record<PauseProblem, string> = {
  endsBefore: 'The last day comes before the first.',
  // From the shared limits (pauses.md §1), so the words follow them (QA 2 on #1113)
  tooLong: `A break can be up to ${daysWords(PAUSE_MAX_DAYS)}.`,
  tooFarBack: `A break can start up to ${daysWords(PAUSE_BACKDATE_DAYS)} back.`,
  tooFarAhead: 'A break can start up to a year ahead.',
  overlap: 'That overlaps another break.',
  tooMany: `You have ${MAX_OPEN_PAUSES} breaks planned. Remove one to add another.`,
};
