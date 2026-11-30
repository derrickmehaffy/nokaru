/**
 * When the evening check next fires: today at its time if nothing is logged yet and the time
 * hasn't passed, else tomorrow. Phone-local wall time (a Date's local fields), so a DST change
 * keeps 8:00 PM at 8:00 PM.
 */

/** `YYYY-MM-DD` of `ms` in the phone's zone. */
export function phoneDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The instant of `time` on the phone-local day `offset` days after `ms`'s. */
function at(ms: number, offset: number, time: string): number {
  const d = new Date(ms);
  const [h, m] = time.split(':').map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, h, m, 0, 0).getTime();
}

/**
 * The next evening-check instant after `now`. `loggedToday`: the phone's today has a meal or a
 * day off (a day off counts as logged: no nudge on it).
 */
export function nextEveningAt(now: number, time: string, loggedToday: boolean): number {
  const today = at(now, 0, time);
  return !loggedToday && now < today ? today : at(now, 1, time);
}

/** expo-notifications' weekly trigger for Monday at `time` (weekday 1 is Sunday). */
export function mondayTrigger(time: string): { weekday: number; hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number);
  return { weekday: 2, hour, minute };
}
