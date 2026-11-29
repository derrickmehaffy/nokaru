/**
 * The check-in's answers, written to the week's `check_ins` row: each one is the local row plus
 * one outbox op in one transaction (data.ts), so every answer works offline. Nothing is written
 * on open, and Later / "Ask me next week" write nothing (A14).
 *
 * The one exception is an accepted target change: it is recorded only after the profile write
 * succeeded (PM ruling, K5; see profileChange.ts), so a failed save leaves no answer behind.
 *
 * `ifThenEvents` is the week's whole list and always starts with this week's `checkIn` event
 * (model.ts), so replaying the history next week sees the check-in (drops, graduations).
 */
import type { IfThenEventRecord, OfferOption, PlanArea } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { completeCheckIn, saveCheckIn, type CheckInRow, type CheckInWrite } from './data';
import { noteSampleCheckIn, sampleWeeksHere } from './devSample';
import type { CheckInWeekModel } from './model';

/** What was offered, as stored in `adjustmentOffered`. */
export type OfferedAdjustment =
  | { key: 'safety.fast'; from: number | null; newTarget: number }
  | { key: 'offer.slow'; option: OfferOption; options: OfferOption[] };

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
 * The answer to an offer: 'declined' (No thanks), or 'accepted' **after** the profile write
 * succeeded. `stepsChange` for an accepted steps option.
 */
export function recordOffer(
  db: Db,
  week: CheckInWeekModel,
  offered: OfferedAdjustment,
  response: 'accepted' | 'declined',
  stepsChange: CheckInWrite['stepsChange'] = undefined,
): CheckInRow {
  const write: CheckInWrite = { ...base(week), adjustmentOffered: offered as unknown as Record<string, unknown>, adjustmentResponse: response };
  if (stepsChange !== undefined) write.stepsChange = stepsChange;
  return save(db, write);
}

/** Undo of the accepted fast +200 (after the profile is back): stored as `null` (K3). */
export function recordUndo(db: Db, week: CheckInWeekModel): CheckInRow {
  return save(db, { weekOf: week.weekOf, adjustmentResponse: null });
}

/** Done: completes the week (offline-safe), with the `checkIn` event first in the list. */
export function finishCheckIn(db: Db, week: CheckInWeekModel): CheckInRow {
  return save(db, base(week), true);
}
