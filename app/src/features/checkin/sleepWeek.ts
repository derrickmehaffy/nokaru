/**
 * The check-in's sleep line (P7 PR 2, design 2026-12-02-sleep-app §4): worked out on the device when
 * the check-in is shown, from the week's `sleep_nights` rows. It's never part of the week's stats,
 * so it's never stored on the check-in or sent with it (contract sleep.md §2; Security on #432).
 *
 * - Shown only with at least 4 of the 7 nights recorded.
 * - "asleep" becomes "in bed" when any night of the week was unstaged.
 * - Bedtime consistency: how many nights started within ±45 minutes of the week's median start,
 *   each in its own zone, counted from 18:00 so midnight doesn't split them.
 * - No scores, colours, "debt" or targets: plain numbers only.
 */
export const MIN_NIGHTS = 4;
export const BEDTIME_WINDOW_MIN = 45;

export interface NightLite {
  localDate: string;
  minutesAsleep: number;
  sleepStart: string | null;
  staged: boolean;
  timeZone: string;
}

export interface SleepWeek {
  /** Nights with a row, of the 7. */
  recorded: number;
  /** The average time asleep (or in bed), whole minutes. */
  avgMinutes: number;
  /** Any night unstaged: the line says "in bed". */
  inBed: boolean;
  /** Nights starting within ±45 minutes of the median start; null with fewer than 2 starts. */
  nearUsualBedtime: number | null;
  /** Each of the 7 dates' minutes, null where there's no night (for the sparkline). */
  perDay: (number | null)[];
}

/** Minutes after 18:00 local, so a night's start sorts without wrapping at midnight. */
export function bedtimeMinutes(iso: string, tz: string): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
    const [h, m] = hm.split(':').map(Number);
    return (h * 60 + m - 18 * 60 + 1440) % 1440;
  } catch {
    // An unknown zone on a row: no bedtime for that night
    return null;
  }
}

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** The week's sleep line, or null when fewer than 4 of its 7 nights are recorded. */
export function sleepWeek(dates: readonly string[], nights: readonly NightLite[]): SleepWeek | null {
  const byDate = new Map(nights.map((n) => [n.localDate, n]));
  const week = dates.map((d) => byDate.get(d) ?? null);
  const have = week.filter((n): n is NightLite => n !== null);
  if (have.length < MIN_NIGHTS) return null;
  const starts = have.map((n) => (n.sleepStart ? bedtimeMinutes(n.sleepStart, n.timeZone) : null)).filter((m): m is number => m !== null);
  const mid = starts.length >= 2 ? median(starts) : null;
  return {
    recorded: have.length,
    avgMinutes: Math.round(have.reduce((sum, n) => sum + n.minutesAsleep, 0) / have.length),
    inBed: have.some((n) => !n.staged),
    nearUsualBedtime: mid === null ? null : starts.filter((m) => Math.abs(m - mid) <= BEDTIME_WINDOW_MIN).length,
    perDay: week.map((n) => (n ? n.minutesAsleep : null)),
  };
}

/** "7 h 05 m". */
export const hoursMinutes = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} m`;
