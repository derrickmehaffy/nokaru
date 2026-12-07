/**
 * The ad-hoc workout in progress (1.4.0, docs/superpowers/specs/2026-12-01-adhoc-workouts-design.md).
 * Like the gym draft, it is only timestamps, persisted to the kv-store on every change: nothing has
 * to tick in the background, an app kill or the fold/unfold remount loses nothing, and the ongoing
 * notification's chronometer shows the moving time on its own.
 *
 * Moving time is the time since the start minus the paused stretches (an open pause counts up to now).
 */
import Storage from 'expo-sqlite/kv-store';

export const ACTIVITY_DRAFT_KEY = 'activity.draft';
/** The design's bound: a session is at most 24 h. */
export const MAX_SESSION_MS = 24 * 3600_000;

export const ACTIVITY_TYPES = ['walk', 'run', 'ride', 'hike', 'elliptical', 'row', 'swim', 'yoga', 'other'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const isActivityType = (v: unknown): v is ActivityType => (ACTIVITY_TYPES as readonly unknown[]).includes(v);

export interface Pause {
  from: number;
  /** null while the pause is still on. */
  to: number | null;
}

export interface ActivityDraft {
  v: 1;
  clientId: string;
  type: ActivityType;
  startedAt: number;
  pauses: Pause[];
  /** Set when "hold to finish" completes: the summary shows it until it's saved or discarded. */
  endedAt: number | null;
  /** GPS distance is on for this workout (1.6, walk/run/ride/hike only). A switch, not a location. */
  gps?: boolean;
  /**
   * The GPS total in metres, set at finish so the summary has it after the service stops (and after
   * a restart). A total only, like `distanceM`: never a position (Security §11.3).
   */
  gpsDistanceM?: number | null;
  /** Only approximate location was granted: the distance is rough (§4). */
  gpsApproximate?: boolean;
}

export const isPaused = (d: ActivityDraft): boolean => d.endedAt == null && d.pauses.at(-1)?.to === null;

/** The paused milliseconds up to `at` (an open pause counts to `at`; pauses are clipped to [start, at]). */
export function pausedMs(d: ActivityDraft, at: number): number {
  let ms = 0;
  for (const p of d.pauses) {
    const from = Math.max(p.from, d.startedAt);
    const to = Math.min(p.to ?? at, at);
    if (to > from) ms += to - from;
  }
  return ms;
}

/** Moving time in ms at `now` (or at the end, once finished), never negative, at most 24 h. */
export function movingMs(d: ActivityDraft, now: number): number {
  const at = d.endedAt ?? now;
  return Math.min(MAX_SESSION_MS, Math.max(0, at - d.startedAt - pausedMs(d, at)));
}

/**
 * The chronometer's base for the ongoing notification: the start moved later by the paused time,
 * so (now − base) is the moving time while it runs.
 */
export const chronometerBase = (d: ActivityDraft, now: number): number => d.startedAt + pausedMs(d, now);

export function start(type: ActivityType, clientId: string, now: number, gps = false): ActivityDraft {
  return { v: 1, clientId, type, startedAt: now, pauses: [], endedAt: null, ...(gps ? { gps: true } : {}) };
}

export function pause(d: ActivityDraft, now: number): ActivityDraft {
  if (d.endedAt != null || isPaused(d)) return d;
  return { ...d, pauses: [...d.pauses, { from: now, to: null }] };
}

export function resume(d: ActivityDraft, now: number): ActivityDraft {
  if (d.endedAt != null || !isPaused(d)) return d;
  const pauses = d.pauses.slice(0, -1).concat({ from: d.pauses.at(-1)!.from, to: Math.max(now, d.pauses.at(-1)!.from) });
  return { ...d, pauses };
}

/** Finish: an open pause closes at the end; the end is capped at 24 h after the start. */
export function finish(d: ActivityDraft, now: number): ActivityDraft {
  if (d.endedAt != null) return d;
  const end = Math.min(now, d.startedAt + MAX_SESSION_MS);
  const pauses = d.pauses.map((p) => (p.to === null ? { ...p, to: Math.max(p.from, end) } : p));
  return { ...d, pauses, endedAt: end };
}

/** "12:34" under an hour, "1:02:03" after. */
export function clockText(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// --- persistence ----------------------------------------------------------------------

function valid(v: unknown): v is ActivityDraft {
  const d = v as ActivityDraft;
  return (
    !!d &&
    d.v === 1 &&
    typeof d.clientId === 'string' &&
    isActivityType(d.type) &&
    Number.isFinite(d.startedAt) &&
    Array.isArray(d.pauses) &&
    d.pauses.every((p) => Number.isFinite(p?.from) && (p.to === null || Number.isFinite(p.to))) &&
    (d.endedAt === null || Number.isFinite(d.endedAt)) &&
    (d.gps === undefined || typeof d.gps === 'boolean') &&
    (d.gpsDistanceM === undefined || d.gpsDistanceM === null || (Number.isFinite(d.gpsDistanceM) && d.gpsDistanceM >= 0)) &&
    (d.gpsApproximate === undefined || typeof d.gpsApproximate === 'boolean')
  );
}

export function loadActivityDraft(): ActivityDraft | null {
  try {
    const raw = Storage.getItemSync(ACTIVITY_DRAFT_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveActivityDraft(d: ActivityDraft): void {
  try {
    Storage.setItemSync(ACTIVITY_DRAFT_KEY, JSON.stringify(d));
  } catch {
    // Kept in memory for this run
  }
}

export function clearActivityDraft(): void {
  try {
    Storage.removeItemSync(ACTIVITY_DRAFT_KEY);
  } catch {
    // nothing stored
  }
}
