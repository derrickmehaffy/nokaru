/**
 * The reminder budget's planner (docs/reference/reminder-budget.md §3, #495). Pure: the prefs, the
 * time and today's facts in, one planned notification per window out.
 *
 * - **One per window, at most 3 a day:** each window (morning, afternoon, evening) gets one pending
 *   notification, at its time on the next day anything is due in it, up to 8 days ahead (so a
 *   Monday-only check-in is always there). Several reminders due in one window come as one.
 * - **Quiet hours:** a window whose time falls in them never fires.
 * - **Skip when done:** the evening check after anything is logged today; water when a drink was
 *   logged in the hour before; the weigh-in after a weight today; the gym day after a session today.
 *   Today's facts only: a later day's are unknown, and the app re-plans whenever they change.
 * Phone-local wall time (a Date's local fields), so a DST change keeps 8:00 PM at 8:00 PM.
 */
import { WINDOW_KEYS, type PushKind, type ReminderPrefs, type WindowKey } from './prefs';

/** `YYYY-MM-DD` of `ms` in the phone's zone. */
export function phoneDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The instant of `time` on the phone-local day `offset` days after `ms`'s. */
export function at(ms: number, offset: number, time: string): number {
  const d = new Date(ms);
  const [h, m] = time.split(':').map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, h, m, 0, 0).getTime();
}

/** How recent a drink skips a water reminder. */
export const WATER_SKIP_MS = 3600_000;
/** How far ahead a window looks for a day with something due. */
export const HORIZON_DAYS = 8;

/** Whether a time of day is inside quiet hours (which may cross midnight). */
export function isQuiet(time: string, quiet: { from: string; to: string }): boolean {
  return quiet.from < quiet.to ? time >= quiet.from && time < quiet.to : time >= quiet.from || time < quiet.to;
}

/** What the app knows about today (the phone's day) when it plans. */
export interface TodayFacts {
  /** A meal or a day off is in today. */
  logged: boolean;
  /** The latest live drink (epoch ms), or null. */
  lastDrinkAt: number | null;
  /** A weight is in today. */
  weighed: boolean;
  /** A gym session is in today. */
  trained: boolean;
  /**
   * Planned breaks (pauses.md §3c): the phone days inside a live break, within the planning
   * horizon. Nothing is due on them, so a break is quiet from its first day. Optional: none.
   */
  pausedDates?: readonly string[];
}

export interface PlannedWindow {
  window: WindowKey;
  at: number;
  /** Highest priority first (it picks the channel and leads the text). */
  kinds: PushKind[];
}

/** Which kind leads a combined reminder (and whose channel it uses). */
export const KIND_ORDER: readonly PushKind[] = ['checkin', 'evening', 'weighIn', 'gym', 'water'];

/** The kinds due in window `w` at `fire` (`offset` 0 is today). */
function dueAt(prefs: ReminderPrefs, w: WindowKey, fire: number, offset: number, facts: TodayFacts, checkinEnabled: boolean): PushKind[] {
  // A planned break: nothing asks on its days (pauses.md §3c)
  if (facts.pausedDates?.includes(phoneDate(fire))) return [];
  const weekday = new Date(fire).getDay();
  const due: PushKind[] = [];
  if (prefs.checkin.on && checkinEnabled && prefs.checkin.window === w && weekday === 1) due.push('checkin');
  if (prefs.evening.on && w === 'evening' && !(offset === 0 && facts.logged)) due.push('evening');
  if (prefs.weighIn.on && w === 'morning' && !(offset === 0 && facts.weighed)) due.push('weighIn');
  if (prefs.gym.on && prefs.gym.window === w && prefs.gym.days.includes(weekday) && !(offset === 0 && facts.trained)) due.push('gym');
  const justDrank = facts.lastDrinkAt != null && facts.lastDrinkAt >= fire - WATER_SKIP_MS && facts.lastDrinkAt < fire;
  if (prefs.water.on && prefs.water.windows.includes(w) && !justDrank) due.push('water');
  return KIND_ORDER.filter((k) => due.includes(k));
}

/** The reminders that are on and use window `w` (whatever day they're due). */
export function windowKinds(prefs: ReminderPrefs, w: WindowKey): PushKind[] {
  const on: PushKind[] = [];
  if (prefs.checkin.on && prefs.checkin.window === w) on.push('checkin');
  if (prefs.evening.on && w === 'evening') on.push('evening');
  if (prefs.weighIn.on && w === 'morning') on.push('weighIn');
  if (prefs.gym.on && prefs.gym.window === w) on.push('gym');
  if (prefs.water.on && prefs.water.windows.includes(w)) on.push('water');
  return KIND_ORDER.filter((k) => on.includes(k));
}

/** The next notification of each window, if any (oldest first). */
export function planWindows(now: number, prefs: ReminderPrefs, facts: TodayFacts, opts: { checkinEnabled: boolean }): PlannedWindow[] {
  const out: PlannedWindow[] = [];
  for (const w of WINDOW_KEYS) {
    const time = prefs.times[w];
    if (isQuiet(time, prefs.quiet)) continue;
    for (let offset = 0; offset < HORIZON_DAYS; offset++) {
      const fire = at(now, offset, time);
      if (fire <= now) continue;
      const kinds = dueAt(prefs, w, fire, offset, facts, opts.checkinEnabled);
      if (kinds.length > 0) {
        out.push({ window: w, at: fire, kinds });
        break;
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
