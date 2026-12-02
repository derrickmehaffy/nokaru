/**
 * Session effort (P13; docs/contracts/session-effort.md, docs/reference/session-effort.md): the
 * user's own "how hard was it overall?" (session-RPE, 0–10) × minutes, worked out on the device.
 * Pure, so the chips, the weekly sums and the comparison are pinned by tests.
 *
 * The PM's scale: four chips, Easy 3 / OK 5 / Hard 7 / Very hard 9. An unrated activity shows its
 * `feel` as 3 / 5 / 7 "from how it felt" (display only: never written to `effort`).
 *
 * Never: injury risk, "overtraining", strain or recovery scores, ratios or targets (contract §5).
 * The weekly line compares the user only with their own recent weeks.
 */

export const EFFORT_CHIPS = [
  { key: 'easy', value: 3, label: 'Easy' },
  { key: 'ok', value: 5, label: 'OK' },
  { key: 'hard', value: 7, label: 'Hard' },
  { key: 'veryHard', value: 9, label: 'Very hard' },
] as const;

export const effortCopy = {
  question: 'How hard was it overall?',
  questionHint: 'Optional. You can change it later.',
  fromFeel: 'from how it felt',
  effort: (n: number) => `Effort ${n}`,
  weekByWeek: 'Week by week',
  strength: 'Strength',
  cardio: 'Cardio',
  easy: 'Easy movement',
  minutes: (n: number) => `${n} min`,
  total: (n: number) => `Effort ${n}`,
  lighter: 'Last week was lighter than your usual week',
  about: 'Last week was about your usual',
  heavier: 'Last week was heavier than your usual week',
  info: "Effort is your own rating × minutes, a common way coaches track training. Nokaru compares each week with your recent weeks so you can spot patterns. It's not medical advice.",
} as const;

/** The chip a stored rating shows as selected (the nearest chip; ratings from other apps may be any 0–10). */
export function chipFor(effort: number | null | undefined): (typeof EFFORT_CHIPS)[number]['key'] | null {
  if (effort == null || !Number.isInteger(effort) || effort < 0 || effort > 10) return null;
  let best: (typeof EFFORT_CHIPS)[number] = EFFORT_CHIPS[0];
  for (const c of EFFORT_CHIPS) if (Math.abs(c.value - effort) < Math.abs(best.value - effort)) best = c;
  return best.key;
}

const FEEL_EFFORT = { easy: 3, ok: 5, hard: 7 } as const;

/** A session's effort for display: its own rating, else an activity's feel (3 / 5 / 7) marked as such. */
export function shownEffort(s: { effort?: number | null; feel?: 'easy' | 'ok' | 'hard' | null }): { value: number; fromFeel: boolean } | null {
  if (s.effort != null && Number.isInteger(s.effort) && s.effort >= 0 && s.effort <= 10) return { value: s.effort, fromFeel: false };
  if (s.feel && s.feel in FEEL_EFFORT) return { value: FEEL_EFFORT[s.feel], fromFeel: true };
  return null;
}

export type SessionKind = 'strength' | 'cardio' | 'easy';

/** One session as the weekly view needs it. */
export interface EffortSession {
  localDate: string;
  minutes: number;
  kind: 'gym' | 'activity';
  /** The activity type (walk, run…); null for a gym session. */
  type: string | null;
  effort: number | null;
  feel?: 'easy' | 'ok' | 'hard' | null;
}

/** Strength (gym), cardio, or easy movement: a walk or hike rated under Hard (or not rated harder). */
export function kindOf(s: EffortSession): SessionKind {
  if (s.kind === 'gym') return 'strength';
  const e = shownEffort(s);
  if ((s.type === 'walk' || s.type === 'hike') && (e == null || e.value < 7)) return 'easy';
  return 'cardio';
}

export interface EffortWeek {
  /** The Monday the week starts on (YYYY-MM-DD). */
  weekOf: string;
  minutes: Record<SessionKind, number>;
  /** Σ effort × minutes over the sessions with a rating (or an activity's feel). */
  total: number;
  /** Sessions that counted towards `total`. */
  rated: number;
}

const DAY_MS = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The Monday of `date`'s week (Monday first, like the check-in week). */
export const mondayOf = (date: string) => iso(utc(date) - ((new Date(utc(date)).getUTCDay() + 6) % 7) * DAY_MS);

/** The last `count` weeks ending with `today`'s week, oldest first. */
export function effortWeeks(sessions: readonly EffortSession[], today: string, count = 6): EffortWeek[] {
  const last = mondayOf(today);
  const weeks: EffortWeek[] = Array.from({ length: count }, (_, i) => ({
    weekOf: iso(utc(last) - (count - 1 - i) * 7 * DAY_MS),
    minutes: { strength: 0, cardio: 0, easy: 0 },
    total: 0,
    rated: 0,
  }));
  const byWeek = new Map(weeks.map((w) => [w.weekOf, w]));
  for (const s of sessions) {
    if (s.localDate > today || !(s.minutes > 0)) continue;
    const w = byWeek.get(mondayOf(s.localDate));
    if (!w) continue;
    const minutes = Math.round(s.minutes);
    w.minutes[kindOf(s)] += minutes;
    const e = shownEffort(s);
    if (e) {
      w.total += e.value * minutes;
      w.rated += 1;
    }
  }
  return weeks;
}

/**
 * Last complete week against the user's own four weeks before it (contract §5): lighter under 80% of
 * their average, heavier over 120%, else about the same. Null with fewer than 2 rated weeks among the
 * four (minutes only, no comparison). The week in progress is never compared: it's always partial.
 */
export function lastWeekVsUsual(weeks: readonly EffortWeek[]): 'lighter' | 'about' | 'heavier' | null {
  if (weeks.length < 6) return null;
  const last = weeks[weeks.length - 2];
  const before = weeks.slice(weeks.length - 6, weeks.length - 2).filter((w) => w.rated > 0);
  if (before.length < 2 || last.rated === 0) return null;
  const usual = before.reduce((s, w) => s + w.total, 0) / before.length;
  if (!(usual > 0)) return null;
  const r = last.total / usual;
  return r < 0.8 ? 'lighter' : r > 1.2 ? 'heavier' : 'about';
}
