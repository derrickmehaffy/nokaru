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

/** How often the water reminder comes, and how recent a drink skips one. */
export const WATER_EVERY_MS = 2 * 3600_000;
export const WATER_SKIP_MS = 3600_000;

/**
 * The next water reminder after `now`: the slots are `from`, then every 2 h up to `to` (phone-
 * local, today then tomorrow). A slot with a drink logged in the hour before it is skipped.
 */
export function nextWaterAt(now: number, from: string, to: string, lastDrinkAt: number | null): number | null {
  for (const offset of [0, 1, 2]) {
    const start = at(now, offset, from);
    const end = at(now, offset, to);
    for (let slot = start; slot <= end; slot += WATER_EVERY_MS) {
      if (slot <= now) continue;
      if (lastDrinkAt != null && lastDrinkAt >= slot - WATER_SKIP_MS && lastDrinkAt < slot) continue;
      return slot;
    }
  }
  return null;
}

/** expo-notifications' weekly trigger for Monday at `time` (weekday 1 is Sunday). */
export function mondayTrigger(time: string): { weekday: number; hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number);
  return { weekday: 2, hour, minute };
}
