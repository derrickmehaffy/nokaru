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
import type { IfThenEventRecord, OfferOption } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { completeCheckIn, saveCheckIn, type CheckInRow, type CheckInWrite } from './data';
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

/** The fields every write carries: the row's number, its stats and the safety keys shown. */
function base(week: CheckInWeekModel): CheckInWrite {
  return {
    weekOf: week.weekOf,
    weekNo: week.weekNo,
    stats: statsSnapshot(week),
    safety: week.decision.messages.map((m) => m.key),
  };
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
  return saveCheckIn(db, write);
}

/** Skip: the suggestion and its answer, no event. */
export function recordSkip(db: Db, week: CheckInWeekModel, suggestion: Record<string, unknown>): CheckInRow {
  return saveCheckIn(db, { ...base(week), suggestion, suggestionResponse: 'skipped' });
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
  return saveCheckIn(db, write);
}

/** Undo of the accepted fast +200 (after the profile is back): stored as `null` (K3). */
export function recordUndo(db: Db, week: CheckInWeekModel): CheckInRow {
  return saveCheckIn(db, { weekOf: week.weekOf, adjustmentResponse: null });
}

/** Done: completes the week (offline-safe), with the `checkIn` event first in the list. */
export function finishCheckIn(db: Db, week: CheckInWeekModel): CheckInRow {
  return completeCheckIn(db, { ...base(week), ifThenEvents: [week.ifThen.checkInEvent, ...weekAnswers(week)] });
}
