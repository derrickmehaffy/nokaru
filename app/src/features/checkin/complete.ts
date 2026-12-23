/**
 * The check-in's answers, written to the week's `check_ins` row: each one is the local row plus
 * one outbox op in one transaction (data.ts), so every answer works offline. Nothing is written
 * on open, and Later / "Ask me next week" write nothing (A14).
 *
 * The one exception is an accepted target change (and the fast +200's Undo): it waits for the
 * profile patch and is recorded only once the server has acknowledged it (PM ruling, K5;
 * follow-up 3: offerAnswer/undoAnswer build it, profileSync.ts queues it, recordPendingCheckIns
 * writes it), so a refused or never-sent change leaves no answer behind.
 *
 * `ifThenEvents` is the week's whole list and always starts with this week's `checkIn` event
 * (model.ts), so replaying the history next week sees the check-in (drops, graduations).
 */
import type { GoalOfferOption, IfThenEventRecord, PlanArea, Profile } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { ApiError } from '@/api/client';
import type { PendingCheckIn, ProfilePatch, RecordOutcome } from '@/state/profilePatch';
import { completeCheckIn, findCheckIn, saveCheckIn, type CheckInRow, type CheckInWrite } from './data';
import { noteSampleCheckIn, sampleWeeksHere } from './devSample';
import type { CheckInWeekModel } from './model';

/** What was offered, as stored in `adjustmentOffered`. */
export type OfferedAdjustment =
  | { key: 'safety.fast'; from: number | null; newTarget: number }
  | { key: OfferKey; option: GoalOfferOption; options: GoalOfferOption[] };

/** The adaptive offers' keys (maintenance.md §3 adds `offer.maintain` and `offer.steady`). */
export const OFFER_KEYS = ['offer.slow', 'offer.maintain', 'offer.steady'] as const;
export type OfferKey = (typeof OFFER_KEYS)[number];

/**
 * The profile change an accepted offer makes (maintenance.md §1, §2 for the goal switches):
 * - a calorie step, either way: the new target;
 * - more steps: the new steps target;
 * - start maintaining: the goal, the centre the card showed (`centreKg`) and the goal weight equal
 *   to it;
 * - lose again: the goal, with the goal weight the user entered below the current weight (`goalKg`,
 *   the goal sheet, QA 2 on #1066); without one, the centre as before.
 * A goal switch keeps a computed calorie target computed (it follows the goal); a hand-set one
 * takes the offered number, so the target is what the card showed.
 */
export function offerPatch(o: GoalOfferOption, profile: Pick<Profile, 'calorieTarget' | 'goalWeightKg' | 'maintainWeightKg'>, goalKg?: number): ProfilePatch {
  const target = (n: number): ProfilePatch => (profile.calorieTarget != null ? { calorieTarget: n } : {});
  switch (o.kind) {
    case 'decreaseKcal':
    case 'increaseKcal':
      return { calorieTarget: o.newTarget };
    case 'increaseSteps':
      return { stepsTarget: o.newStepsTarget };
    case 'startMaintenance':
      return { goal: 'maintain', maintainWeightKg: o.centreKg, goalWeightKg: o.centreKg, ...target(o.newTarget) };
    case 'restartLoss':
      return { goal: 'lose', goalWeightKg: goalKg ?? profile.maintainWeightKg ?? profile.goalWeightKg, ...target(o.newTarget) };
  }
}

/** The week's stats as stored on the row (information only; the history never reads them). */
export function statsSnapshot(week: CheckInWeekModel): Record<string, unknown> {
  const r = week.rateShown;
  return {
    ...week.inputs.stats,
    rate: r.status === 'ok' ? { status: r.status, lossPctPerWeek: r.lossPctPerWeek, lossKgPerWeek: r.lossKgPerWeek } : { status: r.status },
  };
}

/**
 * The fields every write carries: the row's number, its stats, the safety keys shown, and the
 * week's events (this week's `checkIn` first, then the answers so far), so an answered but never
 * completed week still has its check-in in the history.
 */
function base(week: CheckInWeekModel): CheckInWrite {
  return {
    weekOf: week.weekOf,
    weekNo: week.weekNo,
    stats: statsSnapshot(week),
    safety: week.decision.messages.map((m) => m.key),
    ifThenEvents: [week.ifThen.checkInEvent, ...weekAnswers(week)],
  };
}

/**
 * Saves (or completes) the week. With Developer options' sample weeks on this device the row is
 * local only and noted for "Remove sample weeks" (devSample.ts); otherwise it is queued as usual.
 */
function save(db: Db, write: CheckInWrite, complete = false): CheckInRow {
  const localOnly = sampleWeeksHere();
  const row = complete ? completeCheckIn(db, write, { localOnly }) : saveCheckIn(db, write, { localOnly });
  if (localOnly) noteSampleCheckIn(row.clientId);
  return row;
}

/** This week's answers so far (the row's events after the `checkIn` one). */
export function weekAnswers(week: CheckInWeekModel): IfThenEventRecord[] {
  return (week.row?.ifThenEvents ?? []).filter((e) => !(e.type === 'checkIn' && e.week === week.weekNo));
}

/** Adds if-then answers (Try it, Yes / Not really) to the week's list. */
export function recordIfThen(
  db: Db,
  week: CheckInWeekModel,
  events: IfThenEventRecord[],
  suggestion?: { suggestion: Record<string, unknown>; response: string },
): CheckInRow {
  const write: CheckInWrite = { ...base(week), ifThenEvents: [week.ifThen.checkInEvent, ...weekAnswers(week), ...events] };
  if (suggestion) {
    write.suggestion = suggestion.suggestion;
    write.suggestionResponse = suggestion.response;
  }
  return save(db, write);
}

/**
 * Remove plan (the plan menu, after the confirm): a `remove` event for the plan's id, which
 * `ifThenReduce` replays as removed on every device (merge key `remove:week:id`). Not a
 * completion: the week stays due.
 */
export function recordRemove(db: Db, week: CheckInWeekModel, plan: { id: number; area: PlanArea; kind: 'plan' | 'barrier' }): CheckInRow {
  // The plan's area and kind ride along: after a crossed merge renumbers the week's plans, a remove
  // that no longer names this plan is skipped instead of taking another (inputs.ts)
  return recordIfThen(db, week, [{ week: week.weekNo, type: 'remove', id: plan.id, area: plan.area, kind: plan.kind }]);
}

/** Skip: the suggestion and its answer, no event. */
export function recordSkip(db: Db, week: CheckInWeekModel, suggestion: Record<string, unknown>): CheckInRow {
  return save(db, { ...base(week), suggestion, suggestionResponse: 'skipped' });
}

/**
 * The answer to an offer: 'declined' (No thanks) here; 'accepted' waits for the profile patch
 * (offerAnswer). `stepsChange` for an accepted steps option.
 */
export function recordOffer(
  db: Db,
  week: CheckInWeekModel,
  offered: OfferedAdjustment,
  response: 'accepted' | 'declined',
  stepsChange: CheckInWrite['stepsChange'] = undefined,
): CheckInRow {
  const { base: b, answer } = offerAnswer(week, offered, response, stepsChange);
  return save(db, { ...b, ...answer } as CheckInWrite);
}

/** An accepted offer as it waits for the profile patch (recorded by recordPendingCheckIns). */
export function offerAnswer(
  week: CheckInWeekModel,
  offered: OfferedAdjustment,
  response: 'accepted' | 'declined',
  stepsChange: CheckInWrite['stepsChange'] = undefined,
): PendingCheckIn {
  const answer: Record<string, unknown> = { adjustmentOffered: offered as unknown as Record<string, unknown>, adjustmentResponse: response };
  if (stepsChange !== undefined) answer.stepsChange = stepsChange;
  return { weekOf: week.weekOf, card: offered.key === 'safety.fast' ? 'fast' : 'offer', base: { ...base(week) }, answer };
}

/** The rest of the week's row for a steps-target answer (K6) when the week has no row yet. */
export function stepsBase(week: CheckInWeekModel): Record<string, unknown> {
  return { ...base(week) };
}

/** Undo of the accepted fast +200, waiting for the profile to be back: stored as `null` (K3). */
export function undoAnswer(week: CheckInWeekModel): PendingCheckIn {
  return { weekOf: week.weekOf, card: 'fast', base: { weekOf: week.weekOf, weekNo: week.weekNo }, answer: { adjustmentResponse: null } };
}

/**
 * Writes answers that waited for the profile patch, once it was acknowledged
 * (state/profilePatch.ts onSent). The answer goes over the week's row; a week with no row yet gets
 * the rest of the row as it was when the answer was given. Writing the same answer twice changes
 * nothing (a re-sent patch after a kill). One answer failing never blocks the others:
 * - refused as invalid (ApiError 'invalid'): permanent, moved to `rejected` at once;
 * - anything else: kept for the next flush (FU3 review 2) with its attempt count, and dropped with
 *   a warning after MAX_RECORD_ATTEMPTS, so it stops counting as unsynced (minor A).
 */
export const MAX_RECORD_ATTEMPTS = 5;

export function recordPendingCheckIns(db: Db, answers: readonly PendingCheckIn[]): RecordOutcome {
  const out: RecordOutcome = { keep: [], rejected: [], issues: [] };
  for (const a of answers) {
    try {
      const write = findCheckIn(db, a.weekOf) ? { ...a.answer, weekOf: a.weekOf } : { ...a.base, ...a.answer, weekOf: a.weekOf };
      save(db, write as CheckInWrite);
    } catch (e) {
      if (e instanceof ApiError && e.kind === 'invalid') {
        console.warn('checkin: an answer that waited for the profile is invalid; not recorded', e);
        out.rejected.push(a);
        out.issues.push(...(e.issues ?? []));
        continue;
      }
      const attempts = (a.attempts ?? 0) + 1;
      if (attempts >= MAX_RECORD_ATTEMPTS) {
        console.warn(`checkin: an answer that waited for the profile failed to record ${attempts} times; dropped`, e);
        continue;
      }
      console.warn('checkin: could not record an answer that waited for the profile; kept for the next flush', e);
      out.keep.push({ ...a, attempts });
    }
  }
  return out;
}

/** Done: completes the week (offline-safe), with the `checkIn` event first in the list. */
export function finishCheckIn(db: Db, week: CheckInWeekModel): CheckInRow {
  return save(db, base(week), true);
}
