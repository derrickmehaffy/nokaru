/**
 * The bonus incline walk (plan I2; spec §9.1, brief §3.5, plan open questions 1, 2 and 7).
 *
 * A separate bonus session from Move, from plan week 5. Every progression rule is the shared
 * `inclineStep`, with the treadmill's `inclineCap` as its cap; this module only assembles the
 * inputs from local data:
 *  - the state is the last device-only feedback row (incline_feedback); without one (a new
 *    device), the last synced `incline_walk` block, with `lastChange` null; else 25 min, 4 %;
 *  - `lastSession` is that row's rating and its next-day pain answer (asked at the next walk);
 *  - `today` and `lastChangeDate` (device-local dates): a step up needs 7 days since the last
 *    change, up or back (shared #77); the change's date is the feedback row's `localDate`;
 *  - `firstWalkDate` and `walksLogged`: the saved walk sessions (sets-empty, with an incline
 *    walk or the finisher), which unlock the walk without strength sessions (28 days, 6 walks).
 * With no treadmill the walk is the finisher instead (`cardio.incline.unavailable`): no
 * `incline_walk` block and no feedback row are saved, so the state doesn't move and the next
 * walk at a treadmill picks up where it left off.
 *
 * The walk in progress is one kv JSON value (WALK_KEY), like the gym day's draft. Its timer
 * stores wall-clock times only, so a background, a kill, a remount or an unfold never drifts
 * it. It schedules no notification and never touches the rest timer.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import {
  INCLINE_START_WEEK,
  inclineCap,
  inclineStep,
  MAX_INCLINE_PCT,
  PRESETS,
  weekOf,
  type InclineState,
  type InclineStep,
  type WalkRating,
} from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import type { EquipmentProfileValue, GymRow } from '@/features/gyms/schema';
import { copy, fmt } from './copy';
import { nextSequenceNo, saveSession } from './data';
import { loadDraft } from './draft';
import { gymForSession } from './gymToday';
import { inclineFeedback, type InclineFeedbackRow } from './inclineSchema';
import { FINISHER_MINUTES } from './library';
import { localToday } from './readiness';
import { workoutSessions, type WorkoutCardio, type WorkoutSessionRow } from './schema';

export const WALK_KEY = 'gym.walk';

/** The first walk ever (spec §9.1: about 25–30 min, inclines up to 5 %; A11 holds the first). */
export const INCLINE_START: InclineState = { durationMin: 25, peakInclinePct: 4, lastChange: null };

const MIN_MS = 60_000;
const WARM_MIN = 5;
const COOL_MIN = 5;
const CLIMB_MIN = 10;
/** Duration bounds for a state read back from a synced block (the shared rule's own range). */
const MIN_WALK = 25;
const MAX_WALK = 45;

/**
 * Whether Move offers the bonus walk: from plan week 5, or once walks alone unlock it (shared
 * #77: 28 days since the first logged walk and at least 6 walks).
 */
export function bonusWalkOffered(planWeek: number, db?: Db, now: number = clockNow()): boolean {
  if (planWeek >= INCLINE_START_WEEK) return true;
  if (!db) return false;
  return inclineStep({ ...inclineInputs(db, { planWeek, now }) }).action !== 'locked';
}

/** The saved walk sessions (sets-empty, with an incline_walk or finisher block): count and first date. */
export function loggedWalks(db: Db): { count: number; firstDate: string | null } {
  const row = db
    .select({ n: sql<number>`count(*)`, first: sql<string | null>`min(${workoutSessions.localDate})` })
    .from(workoutSessions)
    .where(
      and(
        isNull(workoutSessions.deletedAt),
        sql`json_array_length(${workoutSessions.sets}) = 0`,
        sql`exists (select 1 from json_each(${workoutSessions.cardio}) where json_extract(value, '$.kind') in ('incline_walk', 'finisher') and json_extract(value, '$.minutes') >= ${MIN_WALK_SAVE_MIN})`,
      ),
    )
    .get();
  return { count: Number(row?.n ?? 0), firstDate: row?.first ?? null };
}

/** A walk shorter than this (walked time) is not saved and doesn't count as a logged walk. */
export const MIN_WALK_SAVE_MIN = 5;

/**
 * The gym a walk started now is at, one source for Move's chip and card and the walk screen
 * (QA #78): while a strength session is open, that session's gym and its frozen equipment
 * (the chip can't change then); otherwise the day's pick, trip or default (gymForSession).
 */
export function walkGymNow(db: Db, now: number = clockNow()): { gymClientId: string | null; equipment: EquipmentProfileValue } {
  const d = loadDraft();
  if (d !== null && d.sequenceNo >= nextSequenceNo(db)) return { gymClientId: d.gymClientId, equipment: d.equipment };
  const gym = gymForSession(db, localToday(now));
  return { gymClientId: gym?.clientId ?? null, equipment: walkEquipment(gym) };
}

/** The equipment a walk started now would use: the gym's, or big-box with no gym (as a session). */
export function walkEquipment(gym: Pick<GymRow, 'equipment'> | null): EquipmentProfileValue {
  return gym ? gym.equipment : (PRESETS['big-box'] as EquipmentProfileValue);
}

// --- inputs --------------------------------------------------------------------------------------

/** The newest feedback row (the last walk on this device), or null. */
export function lastFeedback(db: Db): InclineFeedbackRow | null {
  return db.select().from(inclineFeedback).orderBy(desc(inclineFeedback.recordedAt)).limit(1).get() ?? null;
}

/** The last walk, rated and not asked about pain yet: the question the next walk starts with. */
export function pendingPainAsk(db: Db, now: number = clockNow()): InclineFeedbackRow | null {
  const last = lastFeedback(db);
  if (!last || last.rating === null || last.painOverADay !== null) return null;
  // "More than a day after": not askable on the walk's own (device-local) day.
  return walkedToday(last, now) ? null : last;
}

/** Whether a feedback row's walk was on `now`'s device-local date. */
function walkedToday(row: Pick<InclineFeedbackRow, 'recordedAt'>, now: number): boolean {
  return localToday(Date.parse(row.recordedAt)) === localToday(now);
}

/** The answer to cardio.pain.ask: it updates the previous walk's row, before the next step. */
export function answerPain(db: Db, sessionClientId: string, hurt: boolean): void {
  db.update(inclineFeedback).set({ painOverADay: hurt }).where(eq(inclineFeedback.sessionClientId, sessionClientId)).run();
}

/**
 * The state from the last synced incline_walk block (another device's walk), or null.
 * Accepted fallback limit: the block holds the incline actually walked, so after a capped
 * treadmill a new device restarts from that (lower) peak, not the state's own peak.
 */
function stateFromBlock(db: Db): InclineState | null {
  const row = db
    .select({ cardio: workoutSessions.cardio })
    .from(workoutSessions)
    .where(
      and(
        isNull(workoutSessions.deletedAt),
        sql`exists (select 1 from json_each(${workoutSessions.cardio}) where json_extract(value, '$.kind') = 'incline_walk')`,
      ),
    )
    .orderBy(desc(workoutSessions.startedAt))
    .limit(1)
    .get();
  const block = row?.cardio.find((c) => c.kind === 'incline_walk');
  if (!block) return null;
  return {
    durationMin: Math.max(MIN_WALK, Math.min(MAX_WALK, Math.round(block.minutes / 5) * 5)),
    peakInclinePct: Math.max(0, Math.min(MAX_INCLINE_PCT, Math.round(block.inclinePct ?? INCLINE_START.peakInclinePct))),
    lastChange: null,
  };
}

/** inclineStep's inputs, without the cap (the gym decides that: planWalk). */
export function inclineInputs(
  db: Db,
  a: { planWeek: number; now?: number },
): Omit<Parameters<typeof inclineStep>[0], 'cap'> {
  const last = lastFeedback(db);
  const state: InclineState = last
    ? { durationMin: last.durationMin, peakInclinePct: last.peakInclinePct, lastChange: last.lastChange ?? null }
    : (stateFromBlock(db) ?? INCLINE_START);
  // A walk from today whose pain question can't be asked yet counts as no last session (a
  // hold), so a same-day second walk never progresses on an unanswered question.
  const unanswered = last !== null && last.painOverADay === null && walkedToday(last, a.now ?? clockNow());
  const lastSession =
    last && last.rating && !unanswered ? { rating: last.rating, painOverADay: last.painOverADay === true } : null;
  // The last change, up or back: 7 days must pass before the next step up (calendar days, so a
  // walks-only user's plan week, which never moves, can't freeze it).
  const lastChange = db
    .select({ localDate: inclineFeedback.localDate })
    .from(inclineFeedback)
    .where(sql`${inclineFeedback.action} in ('progress', 'stepBack')`)
    .orderBy(desc(inclineFeedback.recordedAt))
    .limit(1)
    .get();
  const walks = loggedWalks(db);
  return {
    state,
    lastSession,
    planWeek: a.planWeek,
    today: localToday(a.now ?? clockNow()),
    lastChangeDate: lastChange?.localDate ?? null,
    firstWalkDate: walks.firstDate,
    walksLogged: walks.count,
  };
}

export type WalkAtGym =
  | { kind: 'walk'; durationMin: number; inclinePct: number; capped: boolean; next: InclineState }
  | { kind: 'unavailable' };

/**
 * The step at this gym's treadmill. `cap` is `inclineCap(equipment)`: null with no treadmill
 * (the finisher instead). A peak above the cap (a lower treadmill than last time) walks at the
 * cap, `capped`, and keeps the state's peak in `next`, so a full treadmill later resumes it.
 */
export function atThisGym(step: InclineStep, cap: number | null): WalkAtGym {
  if (cap === null) return { kind: 'unavailable' };
  const next: InclineState = {
    durationMin: step.durationMin,
    peakInclinePct: step.peakInclinePct,
    lastChange: 'lastChange' in step ? step.lastChange : null,
  };
  return {
    kind: 'walk',
    durationMin: step.durationMin,
    inclinePct: Math.min(step.peakInclinePct, cap),
    capped: step.peakInclinePct > cap,
    next,
  };
}

export interface WalkPlan {
  step: InclineStep;
  at: WalkAtGym;
  /** This gym's treadmill cap (inclineCap), null with none. */
  cap: number | null;
}

/** The next walk for session `sequenceNo`'s plan week at `equipment`. */
export function planWalk(db: Db, a: { sequenceNo: number; equipment: EquipmentProfileValue; now?: number }): WalkPlan {
  const { planWeek } = weekOf(a.sequenceNo);
  const cap = inclineCap(a.equipment);
  const step = inclineStep({ ...inclineInputs(db, { planWeek, now: a.now }), cap });
  return { step, at: atThisGym(step, cap), cap };
}

/**
 * The rating screen's "Next time" line (copy deck): what the next walk's own plan will do. Up
 * fills the deck's `{+5 min / +1% on the steepest part}` with the change inclineStep makes; a
 * hold, repeat or maxed walk reads "same as today"; a step back "back to last week's version".
 */
export function nextTimeLine(step: InclineStep): string {
  if (step.action === 'progress') {
    return copy['cardio.rate.next.up'].replace(/\{(.+) \/ (.+)\}/, (_m, more: string, steeper: string) =>
      step.lastChange === 'incline' ? steeper : more,
    );
  }
  return step.action === 'stepBack' ? copy['cardio.rate.next.back'] : copy['cardio.rate.next.hold'];
}

/** Noon on the device-local day after `now`: when "next time" is planned for. */
export function nextLocalDay(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12).getTime();
}

// --- blocks --------------------------------------------------------------------------------------

export interface WalkBlock {
  kind: 'warm' | 'climb' | 'cool' | 'finisher';
  label: string;
  minutes: number;
  /** Null for the finisher (no treadmill). */
  inclinePct: number | null;
  speed: number | null;
}

/** Spec §9.1: 4–5 % at 3.0–3.2 mph, 7–8 % at 2.8–3.0. */
function climbSpeed(inclinePct: number): number {
  if (inclinePct >= 7) return 2.9;
  if (inclinePct >= 6) return 3.0;
  return 3.1;
}

/**
 * The rolling walk (spec §9.1, the Cardio mockup): a 5-min warm-up at 1 % (0–2 % at 2.8–3.0
 * mph), climbs of up to 10 min that alternate a step below the peak and the peak, ending at the
 * peak, and a 5-min cool-down at 0 % and 2.5 mph. The minutes add up to `durationMin`.
 */
export function walkBlocks(durationMin: number, inclinePct: number): WalkBlock[] {
  const peak = Math.max(0, Math.min(MAX_INCLINE_PCT, inclinePct));
  const middle = durationMin - WARM_MIN - COOL_MIN;
  if (middle < WARM_MIN) {
    return [{ kind: 'climb', label: fmt('cardio.block.climb', { n: 1 }), minutes: durationMin, inclinePct: peak, speed: climbSpeed(peak) }];
  }
  const climbs: number[] = [];
  for (let left = middle; left > 0; left -= CLIMB_MIN) climbs.push(Math.min(CLIMB_MIN, left));
  const out: WalkBlock[] = [
    { kind: 'warm', label: fmt('cardio.block.warm'), minutes: WARM_MIN, inclinePct: Math.min(1, peak), speed: 2.9 },
  ];
  climbs.forEach((minutes, i) => {
    const fromEnd = climbs.length - 1 - i;
    const pct = fromEnd % 2 === 0 ? peak : Math.max(0, peak - 1);
    out.push({ kind: 'climb', label: fmt('cardio.block.climb', { n: i + 1 }), minutes, inclinePct: pct, speed: climbSpeed(pct) });
  });
  out.push({ kind: 'cool', label: fmt('cardio.block.cool'), minutes: COOL_MIN, inclinePct: 0, speed: 2.5 });
  return out;
}

// --- the walk in progress ------------------------------------------------------------------------

export interface WalkTimer {
  /** Epoch ms the walk started. */
  startedAt: number;
  /** Epoch ms of the pause in progress, or null. */
  pausedAt: number | null;
  /** Total of finished pauses. */
  pausedMs: number;
  /** Time jumped over by Skip block (not walked). */
  skippedMs: number;
}

/**
 * The walk in progress. `kind: 'finisher'` is the no-treadmill fallback (one easy block). The
 * plan (`next`, `action`) is frozen at Start, like the gym day's snapshot.
 */
export interface WalkDraft {
  v: 1;
  kind: 'walk' | 'finisher';
  clientId: string;
  sequenceNo: number;
  planWeek: number;
  localDate: string;
  startedAt: string;
  gymClientId: string | null;
  durationMin: number;
  inclinePct: number | null;
  capped: boolean;
  next: InclineState | null;
  action: InclineStep['action'] | null;
  blocks: WalkBlock[];
  timer: WalkTimer;
  /** Set when the walk ended (time up, or End early): the rating comes next. */
  endedAt: number | null;
}

/** The device's local calendar date for an epoch ms. */
function localDateOf(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function createWalkDraft(a: { clientId: string; sequenceNo: number; gymClientId: string | null; plan: WalkPlan; now: number }): WalkDraft {
  const base = {
    v: 1 as const,
    clientId: a.clientId,
    sequenceNo: a.sequenceNo,
    planWeek: weekOf(a.sequenceNo).planWeek,
    localDate: localDateOf(a.now),
    startedAt: new Date(a.now).toISOString(),
    gymClientId: a.gymClientId,
    timer: { startedAt: a.now, pausedAt: null, pausedMs: 0, skippedMs: 0 },
    endedAt: null,
  };
  if (a.plan.at.kind === 'unavailable') {
    return {
      ...base,
      kind: 'finisher',
      durationMin: FINISHER_MINUTES,
      inclinePct: null,
      capped: false,
      next: null,
      action: null,
      blocks: [{ kind: 'finisher', label: fmt('finisher.short'), minutes: FINISHER_MINUTES, inclinePct: null, speed: null }],
    };
  }
  const at = a.plan.at;
  return {
    ...base,
    kind: 'walk',
    durationMin: at.durationMin,
    inclinePct: at.inclinePct,
    capped: at.capped,
    next: at.next,
    action: a.plan.step.action,
    blocks: walkBlocks(at.durationMin, at.inclinePct),
  };
}

export interface WalkPosition {
  /** Where the walk is (walked plus skipped), clamped to the total. */
  positionMs: number;
  /** Time actually walked (no pauses, no skips). */
  walkedMs: number;
  totalMs: number;
  blockIndex: number;
  blockLeftMs: number;
  done: boolean;
}

/** Where the walk is at `now`, from wall-clock times only. */
export function walkPosition(d: WalkDraft, now: number): WalkPosition {
  const totalMs = d.blocks.reduce((a, b) => a + b.minutes, 0) * MIN_MS;
  const t = d.timer;
  const until = d.endedAt ?? t.pausedAt ?? now;
  const raw = Math.max(0, until - t.startedAt - t.pausedMs);
  const positionMs = Math.min(totalMs, raw + t.skippedMs);
  const walkedMs = Math.max(0, positionMs - t.skippedMs);
  let start = 0;
  let blockIndex = d.blocks.length - 1;
  for (let i = 0; i < d.blocks.length; i++) {
    const end = start + d.blocks[i].minutes * MIN_MS;
    if (positionMs < end) {
      blockIndex = i;
      break;
    }
    start = end;
  }
  const blockEnd = d.blocks.slice(0, blockIndex + 1).reduce((a, b) => a + b.minutes, 0) * MIN_MS;
  return { positionMs, walkedMs, totalMs, blockIndex, blockLeftMs: Math.max(0, blockEnd - positionMs), done: positionMs >= totalMs };
}

export function pauseWalk(d: WalkDraft, now: number): WalkDraft {
  return d.timer.pausedAt !== null ? d : { ...d, timer: { ...d.timer, pausedAt: now } };
}

export function resumeWalk(d: WalkDraft, now: number): WalkDraft {
  const p = d.timer.pausedAt;
  return p === null ? d : { ...d, timer: { ...d.timer, pausedAt: null, pausedMs: d.timer.pausedMs + Math.max(0, now - p) } };
}

/** Skip block: jump to the next block's start (the time jumped isn't counted as walked). */
export function skipBlock(d: WalkDraft, now: number): WalkDraft {
  const pos = walkPosition(d, now);
  if (pos.done) return d;
  return { ...d, timer: { ...d.timer, skippedMs: d.timer.skippedMs + pos.blockLeftMs } };
}

/** The walk is over (time up or End early): the clock stops here. */
export function endWalk(d: WalkDraft, now: number): WalkDraft {
  if (d.endedAt !== null) return d;
  const pos = walkPosition(d, now);
  // Stop at the point reached, so later reads give the same minutes.
  return { ...d, endedAt: d.timer.startedAt + d.timer.pausedMs + pos.positionMs - d.timer.skippedMs };
}

/** Ended with under half the planned minutes walked: saved with no rating (a hold). */
export function walkedUnderHalf(d: WalkDraft, now: number): boolean {
  return walkPosition(d, now).walkedMs < (d.durationMin * MIN_MS) / 2;
}

/**
 * How long past its end a walk in progress still resumes. Later it is stale: offered as
 * "Finish or discard", never resumed silently. The end is when the clock stopped or will stop:
 * `endedAt`, else the pause in progress, else the planned end (startedAt + finished pauses +
 * the total − skipped time). Elapsed wall-clock time only (no local dates), so a walk across
 * midnight or a zone change keeps running.
 */
export const WALK_STALE_GRACE_MS = 90 * MIN_MS;

/** What Move (and Today, read-only) shows for the walk in progress. */
export type WalkResume =
  | { kind: 'running'; leftMin: number; paused: boolean }
  | { kind: 'rate'; min: number }
  | { kind: 'stale'; localDate: string };

/** Whether a walk in progress is stale at `now` (see WALK_STALE_GRACE_MS). */
export function walkIsStale(d: WalkDraft, now: number): boolean {
  const totalMs = d.blocks.reduce((a, b) => a + b.minutes, 0) * MIN_MS;
  const t = d.timer;
  const end = d.endedAt ?? t.pausedAt ?? t.startedAt + t.pausedMs + totalMs - t.skippedMs;
  return now > end + WALK_STALE_GRACE_MS;
}

/**
 * The walk in progress as a card line: running (minutes left, rounded up; paused or not), ended
 * and unrated (or its time ran out while away) → rate, or stale. The finisher has no rating: at
 * its end it reads 0 min left (the walk screen saves it on open).
 */
export function walkResumeState(d: WalkDraft | null, now: number): WalkResume | null {
  if (!d) return null;
  if (walkIsStale(d, now)) return { kind: 'stale', localDate: d.localDate };
  const pos = walkPosition(d, now);
  if (d.kind === 'walk' && (d.endedAt !== null || pos.done)) return { kind: 'rate', min: Math.round(pos.walkedMs / MIN_MS) };
  return { kind: 'running', leftMin: Math.ceil((pos.totalMs - pos.positionMs) / MIN_MS), paused: d.timer.pausedAt !== null };
}

export function loadWalk(): WalkDraft | null {
  try {
    const raw = Storage.getItemSync(WALK_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as WalkDraft | null;
    if (!d || d.v !== 1 || !Array.isArray(d.blocks) || d.blocks.length === 0 || typeof d.timer?.startedAt !== 'number') return null;
    return d;
  } catch {
    return null;
  }
}

export function saveWalkDraft(d: WalkDraft): void {
  try {
    Storage.setItemSync(WALK_KEY, JSON.stringify(d));
  } catch {
    // A storage failure only loses resume-after-kill; the walk on screen still works.
  }
}

export function clearWalk(): void {
  try {
    Storage.removeItemSync(WALK_KEY);
  } catch {
    // ignore
  }
}

// --- save ----------------------------------------------------------------------------------------

/**
 * Returns null (saving nothing) when under MIN_WALK_SAVE_MIN minutes were walked.
 * Saves the walk as a cardio-only session (no sets, so it never advances sequenceNo) and, for a
 * treadmill walk, its device-only feedback row. Idempotent per clientId: saving again after a
 * kill between the save and clearing the draft keeps one session and one row. The no-treadmill
 * fallback saves a `finisher` block and no row, so the incline state doesn't move.
 */
export function saveWalk(db: Db, a: { draft: WalkDraft; rating: WalkRating | null; now: number }): WorkoutSessionRow | null {
  const d = a.draft;
  const minutes = Math.min(90, Math.round(walkPosition(d, a.now).walkedMs / MIN_MS));
  // Under 5 minutes walked (e.g. "End early" at 0:00): nothing is saved or counted (QA #78).
  if (minutes < MIN_WALK_SAVE_MIN) return null;
  const peak = d.inclinePct ?? 0;
  const cardio: WorkoutCardio[] =
    d.kind === 'walk'
      ? [{ kind: 'incline_walk', minutes, inclinePct: peak, speed: climbSpeed(peak) }]
      : [{ kind: 'finisher', minutes, inclinePct: null, speed: null }];
  const row = saveSession(db, {
    clientId: d.clientId,
    localDate: d.localDate,
    startedAt: d.startedAt,
    // The walk's own end when it has one (a stale walk finished the next day keeps it).
    endedAt: new Date(d.endedAt ?? Math.max(Date.parse(d.startedAt), a.now)).toISOString(),
    sequenceNo: d.sequenceNo,
    sets: [],
    cardio,
    gymId: d.gymClientId,
  });
  // A locked step (before week 5, e.g. a deep link) is never recorded.
  if (d.kind === 'walk' && d.next && d.action && d.action !== 'locked') {
    db.insert(inclineFeedback)
      .values({
        sessionClientId: d.clientId,
        planWeek: d.planWeek,
        action: d.action,
        durationMin: d.next.durationMin,
        peakInclinePct: d.next.peakInclinePct,
        lastChange: d.next.lastChange,
        rating: a.rating,
        painOverADay: null,
        recordedAt: new Date(a.now).toISOString(),
        localDate: localToday(a.now),
      })
      .onConflictDoNothing()
      .run();
  }
  return row;
}
