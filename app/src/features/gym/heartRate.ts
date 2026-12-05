/**
 * Heart rate on a gym day (design goal 6; docs/contracts/activity.md §2, #342): per-set summaries,
 * the session's own numbers and each cardio block's, read from Health Connect after the session.
 *
 * - A set's window runs from the previous done set's `doneAt` (or the session's start) to its own
 *   `doneAt`. Its recovery is the fall in the minute after `doneAt`: the rate around `doneAt` (the
 *   10 s before it) less the rate around one minute later (50–70 s after).
 * - Only what the server accepts is sent, so one strap artifact never blocks a session's sync:
 *   averages rounded, any value outside its range null, a max below the average dropped, and a rate
 *   that rose after the set sent as a 0 drop. A set without samples gets no `hr` (null).
 * - A cardio block's window is its `startedAt` plus its minutes; for older rows without one, a
 *   warm-up starts the session and anything else ends it.
 * - Health data: never logged.
 */
import type { ActivityEnrichment, SetHeartRate } from '@nokaru/shared';
import { readEnrichment } from '@/features/activity/enrichment';
import { grantedWorkoutReads, heartRateSamples, type HrSample } from '@/features/health/hc';
import type { WorkoutCardio, WorkoutSet } from './schema';

const MIN = 60_000;
const END_SPAN_MS = 10_000;
const AFTER_FROM_MS = 50_000;
const AFTER_TO_MS = 70_000;

export interface Window {
  start: number;
  end: number;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const inRange = (n: number | null, lo: number, hi: number): number | null => (n != null && Number.isFinite(n) && n >= lo && n <= hi ? n : null);
const between = (samples: readonly HrSample[], from: number, to: number) => samples.filter((s) => s.at >= from && s.at <= to).map((s) => s.bpm);

/** A set's summary over [from, to] with its recovery after `to`; null without samples in the window. */
export function setHeartRate(samples: readonly HrSample[], from: number, to: number): SetHeartRate | null {
  const during = between(samples, from, to);
  if (during.length === 0) return null;
  const avg = inRange(Math.round(mean(during)!), 20, 250);
  let max = inRange(Math.round(Math.max(...during)), 20, 250);
  if (avg != null && max != null && max < avg) max = null;
  const atEnd = mean(between(samples, to - END_SPAN_MS, to));
  const after = mean(between(samples, to + AFTER_FROM_MS, to + AFTER_TO_MS));
  let recoveryDrop: number | null = null;
  if (atEnd != null && after != null) recoveryDrop = inRange(Math.max(0, Math.round(atEnd - after)), 0, 200);
  return { avg, max, recoveryDrop };
}

/** The done sets with a `doneAt`, in the order they were done, each with its window. */
export function setWindows(sets: readonly WorkoutSet[], sessionStart: number): { set: WorkoutSet; window: Window }[] {
  const timed = sets
    .filter((s) => s.done && s.doneAt)
    .map((s) => ({ set: s, at: Date.parse(s.doneAt!) }))
    .filter((x) => Number.isFinite(x.at))
    .sort((a, b) => a.at - b.at);
  let prev = sessionStart;
  return timed.map(({ set, at }) => {
    const window = { start: Math.min(prev, at), end: at };
    prev = at;
    return { set, window };
  });
}

/** A cardio block's window: its startedAt plus its minutes, else derived from the session's times. */
export function cardioWindow(block: WorkoutCardio, sessionStart: number, sessionEnd: number): Window | null {
  if (!(block.minutes > 0)) return null;
  const len = block.minutes * MIN;
  const started = block.startedAt ? Date.parse(block.startedAt) : NaN;
  if (Number.isFinite(started)) return { start: started, end: started + len };
  if (block.kind === 'warmup') return { start: sessionStart, end: Math.min(sessionEnd, sessionStart + len) };
  return { start: Math.max(sessionStart, sessionEnd - len), end: sessionEnd };
}

export interface GymNumbers {
  enrichment: ActivityEnrichment;
  /** The session's sets and blocks with the numbers merged in (the local copy, for display). */
  sets: WorkoutSet[];
  cardio: WorkoutCardio[];
  /** What goes to the server: only the numbers, applied onto its stored sets and blocks. */
  setHeartRates: { exerciseId: string; setIndex: number; hr: SetHeartRate | null }[];
  cardioEnrichment: { index: number; kind: WorkoutCardio['kind']; enrichment: ActivityEnrichment | null }[];
}

/**
 * Reads a finished session's numbers. null when no workout read is granted (nothing was read).
 * Sets keep everything they had; a done set with a `doneAt` gets its `hr` (null without samples).
 */
export async function readGymNumbers(
  session: { startedAt: string; endedAt: string; sets: readonly WorkoutSet[]; cardio: readonly WorkoutCardio[] },
  now: number,
): Promise<GymNumbers | null> {
  const start = Date.parse(session.startedAt);
  const end = Date.parse(session.endedAt);
  if (!Number.isFinite(start) || !(end > start)) return null;
  const reads = await grantedWorkoutReads();
  if (reads.size === 0) return null;
  const enrichment = await readEnrichment(start, end, now);
  if (!enrichment) return null;

  const windows = setWindows(session.sets, start);
  let samples: HrSample[] = [];
  if (reads.has('HeartRate') && windows.length > 0) {
    const from = Math.min(...windows.map((w) => w.window.start));
    const to = Math.max(...windows.map((w) => w.window.end)) + AFTER_TO_MS;
    samples = await heartRateSamples(new Date(from).toISOString(), new Date(to).toISOString());
  }
  const hrOf = new Map<WorkoutSet, SetHeartRate | null>(windows.map(({ set, window }) => [set, setHeartRate(samples, window.start, window.end)]));
  const sets = session.sets.map((s) => (hrOf.has(s) ? { ...s, hr: hrOf.get(s) ?? null } : s));

  const setHeartRates = windows.map(({ set }) => ({ exerciseId: set.exerciseId, setIndex: set.setIndex, hr: hrOf.get(set) ?? null }));

  const cardio: WorkoutCardio[] = [];
  const cardioEnrichment: GymNumbers['cardioEnrichment'] = [];
  for (const [index, block] of session.cardio.entries()) {
    const w = cardioWindow(block, start, end);
    if (!w) {
      cardio.push(block);
      continue;
    }
    const e = await readEnrichment(w.start, w.end, now);
    cardio.push({ ...block, enrichment: e });
    cardioEnrichment.push({ index, kind: block.kind, enrichment: e });
  }
  return { enrichment, sets, cardio, setHeartRates, cardioEnrichment };
}

/** Whether an enrichment holds any number (a read that found something). */
export const hasNumbers = (e: Partial<Pick<ActivityEnrichment, 'avgHr' | 'maxHr' | 'activeKcal' | 'totalKcal' | 'distanceM'>> | null | undefined): boolean =>
  e != null && [e.avgHr, e.maxHr, e.activeKcal, e.totalKcal, e.distanceM].some((v) => v != null);

/** True when a read found anything at all (the session, a block or a set). */
export function gymNumbersFound(n: GymNumbers): boolean {
  return hasNumbers(n.enrichment) || n.sets.some((s) => s.hr) || n.cardio.some((c) => hasNumbers(c.enrichment));
}
