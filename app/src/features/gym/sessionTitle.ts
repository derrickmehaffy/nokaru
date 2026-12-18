/**
 * A gym session's name, in words (UI/UX deep dive #3, owner 2026-12-07): "Full body · Week 3",
 * never "Session 98296 · Week 12+". The session number is the plan's counter, not a name.
 *
 * - **Plan session:** the plan's day ("Full body") and its week. The plan has one day, so that's
 *   its name. Week 1 adds "Easy start" in the gym day's header only (`easyStart`).
 * - **Repeat ("Do this again"):** "Repeat of Dec 1", the day it repeats. Just "Repeat" when that
 *   session isn't on this phone (gym-repeats.md §3), or with `short` (large text).
 * - **Routine:** its saved name (`routineName`, a snapshot on the session).
 * - **Custom plan's day** (a draft's `plan`, training-plans.md §7): the day's user-written name and
 *   the plan's own week, "Day A · Week 2" ("Week 12+" past the plan's end).
 *
 * One function for every place that names a session: the gym day's header, the plan preview,
 * Today's card, Move's card, and the Recent workouts list (App 2).
 */
import { sessionKind } from '@nokaru/shared';

import { copy, fmt } from './copy';
import { shortDate, weekLabel } from './plan';

export interface TitleSource {
  sequenceNo: number;
  repeatOf?: string | null;
  routineId?: string | null;
  routineName?: string | null;
  /** A custom plan's day (a draft's DraftPlan): its name and week name the session. */
  plan?: { dayName: string; weekNo: number; beyondPlan: boolean };
  /** A saved custom-plan session (training-plans.md §5): its plan and week, when `plan` isn't given. */
  planId?: string | null;
  planWeekNo?: number | null;
}

/**
 * A saved session's `plan` for sessionTitle: its day's name (savedPlanDay, user text) and its plan
 * week; undefined for any other session. A plan that isn't on this phone reads "Your plan".
 */
export function savedPlanTitle(
  row: { planId?: string | null; planWeekNo?: number | null },
  day: { name: string } | null,
): TitleSource['plan'] {
  if (!row.planId || !row.planWeekNo) return undefined;
  return { dayName: day?.name ?? copy['gym.header.plan.unknown'], weekNo: row.planWeekNo, beyondPlan: false };
}

/** The repeated session, as this phone knows it (repeatSourceOf, or a draft's `repeat`). */
export interface RepeatOf {
  localDate: string;
}

export function sessionTitle(s: TitleSource, opts: { source?: RepeatOf | null; short?: boolean; easyStart?: boolean } = {}): string {
  const custom = s.plan ?? savedPlanTitle(s, null);
  if (custom) return fmt(custom.beyondPlan ? 'gym.header.plan.beyond' : 'gym.header.plan', { day: custom.dayName, w: custom.weekNo });
  const kind = sessionKind(s);
  const w = weekLabel(s.sequenceNo);
  const plan = opts.easyStart && w === '1' ? copy['gym.header.week1'] : fmt('gym.header', { w });
  if (kind === 'routine') return s.routineName?.trim() || plan;
  if (kind === 'repeat') {
    return opts.source && !opts.short ? fmt('gym.header.repeat', { date: shortDate(opts.source.localDate) }) : copy['gym.header.repeat.short'];
  }
  return plan;
}
