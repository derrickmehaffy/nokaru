/**
 * "Do this again" for a saved gym session (P14 phase 1, design 2026-12-02). The repeat is a normal
 * workout-sessions row that reuses the current highest plan sequenceNo (and its planWeek), so the
 * 12-week plan never advances on any app version (PM ruling 1). Phase 2 (gym-repeats.md): the row
 * names its source in `repeatOf`, sent to the server only with `gymRepeats`, so every device labels
 * it "Repeat · Session {n}" (savedRepeatTitle) instead of a second "Session {n}".
 *
 * startRepeat opens the gym day with the request in its route; the gym day builds the draft
 * (buildRepeatDraft) once the readiness gate has passed, exactly where a plan session's draft is
 * built (initDraft), so the readiness check, its hold and the stop signs run as for a plan session.
 */
import { serverHasLiftLibrary, serverHasSupersets } from '@/features/appConfig/appConfig';
import { liveKeptLifts } from './keptLifts';
import { router } from 'expo-router';
import { SLOTS, isCatalogLift, sessionKind } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { copy, fmt } from './copy';
import { nextSequenceNo } from './data';
import { createRepeatDraft, doneSlotsOf, isOpenDraft, loadDraft, type GymDraft, type RepeatFill } from './draft';
import { newId } from './ids';
import { shortDate } from './plan';
import { startInputs } from './preview';
import { sessionById } from './reviewData';
import { groupsForRepeat, liftRestSec } from './supersets';
import type { WorkoutSessionRow } from './schema';
import { requestStart } from './sessionStart';

export type { RepeatFill };

/** The default fill (PM ruling 3): the usual progression suggestion. */
export const DEFAULT_REPEAT_FILL: RepeatFill = 'next';

/** The gym day's route params for a repeat. */
export interface RepeatRequest {
  clientId: string;
  fill: RepeatFill;
}

/**
 * A saved gym session can be repeated: live, numbered, and with at least one lift that has a done
 * working set (PM: only those are repeated, so with none there is nothing to repeat; an incline walk
 * has no sets at all). A plan lift, or an added one while the server takes added lifts.
 */
export function canRepeat(row: Pick<WorkoutSessionRow, 'sets' | 'sequenceNo' | 'deletedAt'> | null): boolean {
  if (!row || row.deletedAt || row.sequenceNo < 1) return false;
  if (doneSlotsOf(row.sets).size > 0) return true;
  // Added lifts count too (the PM, after QA 1 on #790), while the server takes them: without it a
  // repeat brings none back, so a session of added lifts only would repeat as nothing
  return serverHasLiftLibrary() && (row.sets ?? []).some((s) => s.done && !s.warmup && isCatalogLift(s.exerciseId) && !(SLOTS as readonly string[]).includes(s.exerciseId));
}

/** Whether a gym session is in progress on this device (then no repeat is offered). */
export function gymDraftOpen(db: Db): boolean {
  return isOpenDraft(loadDraft(), nextSequenceNo(db));
}

/** The gym day's link for a repeat. */
export function repeatHref(clientId: string, fill: RepeatFill): string {
  return `/gym/day?repeat=${encodeURIComponent(clientId)}&fill=${fill}`;
}

/** The route's params as a request, or null (a plain gym day). */
export function repeatRequestOf(params: { repeat?: string | string[]; fill?: string | string[] }): RepeatRequest | null {
  const id = Array.isArray(params.repeat) ? params.repeat[0] : params.repeat;
  const f = Array.isArray(params.fill) ? params.fill[0] : params.fill;
  if (!id) return null;
  return { clientId: id, fill: f === 'same' ? 'same' : DEFAULT_REPEAT_FILL };
}

/**
 * Do this again: opens the gym day on a repeat of saved session `clientId`, with weights by `mode`.
 * The draft is built there, after the readiness gate (see the file comment).
 */
export function startRepeat(clientId: string, mode: RepeatFill = DEFAULT_REPEAT_FILL): void {
  // An explicit tap (sessionStart.ts): the gym day may create the repeat. A bare repeat link can't.
  requestStart();
  router.push(repeatHref(clientId, mode) as never);
}

/**
 * The repeat draft for `req`, from the same inputs a plan session starts from (startInputs: today's
 * profile day and gym, last weights by gym, the readiness hold), numbered as the current highest plan
 * session. Null when the session is gone, has no sets, or no plan session counts yet (nothing to
 * reuse): the gym day then starts the plan session as usual.
 */
export function buildRepeatDraft(db: Db, req: RepeatRequest, now: number = clockNow()): GymDraft | null {
  const source = sessionById(db, req.clientId);
  if (!canRepeat(source)) return null;
  const { lastAt: _byGym, lastUsed: _lastUsed, sequenceNo: next, ...inputs } = startInputs(db, now);
  const sequenceNo = next - 1;
  if (sequenceNo < 1) return null;
  // Lift library: added and kept lifts only while the server takes them (`slots` never reach one without)
  const library = serverHasLiftLibrary();
  const draft = createRepeatDraft({
    source: source!,
    fill: req.fill,
    clientId: newId(),
    sequenceNo,
    ...inputs,
    withAdded: library,
    kept: library ? liveKeptLifts(db).map((r) => r.exerciseId) : [],
  });
  // supersets.md §3: the source's groups, for the lifts this repeat has (only while the server takes them)
  const groups = serverHasSupersets() ? groupsForRepeat(source!.supersets, draft, (k) => liftRestSec(draft, k)) : [];
  return groups.length > 0 ? { ...draft, groups } : draft;
}

/** Above this font scale the repeat header drops its date, so it stays one line on the cover (PM). 1.1, not
 * 1.3: the full form for a two-digit session and date needs about 274 dp at 1.15× in a 272 dp box. */
export const REPEAT_HEADER_SHORT_ABOVE = 1.1;

/**
 * The gym day's header for a repeat: "Repeat of Dec 1", or "Repeat" above
 * 1.1× text (`fontScale`), as other cover titles shed extras at large text. Null for a plan draft.
 */
export function repeatHeader(d: Pick<GymDraft, 'repeat'>, fontScale = 1): string | null {
  if (!d.repeat) return null;
  return fontScale > REPEAT_HEADER_SHORT_ABOVE
    ? copy['gym.header.repeat.short']
    : fmt('gym.header.repeat', { date: shortDate(d.repeat.localDate) });
}

/** A saved repeat's source as this phone knows it: its number and day. */
export type RepeatSourceRef = Pick<WorkoutSessionRow, 'sequenceNo' | 'localDate'>;

/**
 * The source of a saved repeat (gym-repeats.md §3): a live session on this phone, or null (a plan or
 * routine session, or a source deleted, purged or not synced here yet).
 */
export function repeatSourceOf(db: Db, row: Pick<WorkoutSessionRow, 'repeatOf' | 'routineId'>): RepeatSourceRef | null {
  if (sessionKind(row) !== 'repeat') return null;
  const src = sessionById(db, row.repeatOf!);
  return src ? { sequenceNo: src.sequenceNo, localDate: src.localDate } : null;
}

/**
 * A saved session's title when it is a repeat, as the gym day's header named it: "Repeat ·
 * Session 7 · Dec 1" from its source (`source`, repeatSourceOf), or just "Repeat" when the source
 * isn't on this phone (gym-repeats.md §3; never the row's own number, which is the plan's). Null for
 * a plan or routine session (their usual title).
 */
export function savedRepeatTitle(row: Pick<WorkoutSessionRow, 'repeatOf' | 'routineId'>, source: RepeatSourceRef | null): string | null {
  if (sessionKind(row) !== 'repeat') return null;
  return source ? fmt('gym.header.repeat', { date: shortDate(source.localDate) }) : copy['gym.saved.repeat.unknown'];
}
