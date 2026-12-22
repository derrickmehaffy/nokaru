/**
 * The consistency calendar (design 2026-12-02-consistency-calendar, PM-approved): a month grid of
 * what happened each day. Pure, so the layout, the spoken labels and the fact line are pinned by
 * tests. A record, never a score: no streaks, no "missed", no goals, no comparison with other months.
 */
import { monthSpan, shownDay } from '@nokaru/shared';
import type { DayMarks } from './queries';

export type Mark = 'workout' | 'activity' | 'food' | 'checkIn' | 'dayOff' | 'break';
/** The order marks are drawn and spoken in. A planned break (pauses.md §3c) is a soft band, last. */
export const MARKS: readonly Mark[] = ['workout', 'activity', 'food', 'checkIn', 'dayOff', 'break'];

export const consistencyCopy = {
  title: 'This month',
  prev: 'Previous month',
  next: 'Next month',
  hint: 'Opens the day',
  // 'Break' / 'planned break': app copy, new for sign-off (pauses.md §3c)
  mark: { workout: 'Workout', activity: 'Activity', food: 'Food logged', checkIn: 'Check-in', dayOff: 'Day off', break: 'Break' } satisfies Record<Mark, string>,
  spoken: { workout: 'workout', activity: 'activity', food: 'food logged', checkIn: 'check-in', dayOff: 'day off', break: 'planned break' } satisfies Record<Mark, string>,
} as const;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number) => String(n).padStart(2, '0');
const utc = (date: string) => new Date(`${date}T00:00:00Z`);

/** "2026-12" for a date. */
export const monthOf = (date: string) => date.slice(0, 7);

/** The month's first and last dates: shared with the connector's month review (#961). */
export { monthSpan };

/** The month next to `month` (`delta` ±1). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export const monthTitle = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** Weeks of the month, Monday first (like the check-in week); null pads the first and last week. */
export function monthGrid(month: string): (string | null)[][] {
  const { from, to } = monthSpan(month);
  const first = (utc(from).getUTCDay() + 6) % 7; // Monday = 0
  const days = Number(to.slice(8));
  const cells: (string | null)[] = [...Array<null>(first).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)];
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The marks of one day. A day off and food can both show (a day off that still had a meal). */
export function marksOn(date: string, m: DayMarks): Mark[] {
  const has: Record<Mark, boolean> = {
    workout: m.workouts.has(date),
    activity: m.activities.has(date),
    food: m.food.has(date),
    checkIn: m.checkIns.has(date),
    dayOff: m.dayOffs.has(date),
    break: m.breaks?.has(date) ?? false,
  };
  return MARKS.filter((k) => has[k]);
}

/** A day can be shown: on or after the start date, and not in the future. */
// Shared with the connector's month review (#961)
export { shownDay };

/** "Tuesday, December 2: workout, food logged". An unmarked day is its date alone: never "nothing" or "missed". */
export function dayLabel(date: string, marks: readonly Mark[]): string {
  const d = utc(date);
  const name = `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return marks.length ? `${name}: ${marks.map((k) => consistencyCopy.spoken[k]).join(', ')}` : name;
}

/**
 * One neutral line of facts for the month (the owner likes seeing his data): "December: workouts on 9
 * days · food logged on 20 days". Days are counted within the shown range only. Null when there's
 * nothing to say (never "nothing logged"). No comparison with other months, no goal.
 */
export function factLine(month: string, m: DayMarks, inRange: (date: string) => boolean): string | null {
  // A planned break's days are left out of the counts (pauses.md §3c): never part of the month's tally
  const count = (s: Set<string>) => [...s].filter((d) => monthOf(d) === month && inRange(d) && !m.breaks?.has(d)).length;
  const moved = count(new Set([...m.workouts, ...m.activities]));
  const food = count(m.food);
  const parts = [moved ? `workouts on ${moved} day${moved === 1 ? '' : 's'}` : '', food ? `food logged on ${food} day${food === 1 ? '' : 's'}` : ''].filter(Boolean);
  return parts.length ? `${MONTHS[Number(month.slice(5, 7)) - 1]}: ${parts.join(' · ')}` : null;
}
