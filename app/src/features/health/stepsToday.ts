/**
 * Today's steps chip (mockups Main / Today-inner, spec §10): which state it is in, and the one
 * narrow read it needs (today's row only).
 *
 * - not connected (or permission revoked): "—" over "steps"; a tap opens Connect;
 * - tracking days 1–14 with no target: the day's steps, and under the chip row the deck's
 *   `steps.baseline` caption, "Building your baseline · day {n} of 14";
 * - a target: "6,120" over "of 6,900";
 * - from day 15 with no target yet: the steps alone. The week-2 check-in owns the baseline from
 *   then on (A18, rolling), so the caption is gone (it never reads "day 15 of 14").
 * Today is the phone's own date (PM ruling: daily steps are device-local days).
 */
import { trackingDay } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { stepsForDay } from './data';

/** The baseline is built over the first two weeks (A18). */
export const BASELINE_DAYS = 14;

export type StepsChipState =
  | { kind: 'notConnected' }
  | { kind: 'baseline'; steps: number | null; day: number }
  | { kind: 'target'; steps: number | null; target: number }
  | { kind: 'noTarget'; steps: number | null };

export function stepsChipState(a: {
  today: string;
  startDate: string | null;
  stepsTarget: number | null;
  todaySteps: number | null;
  connected: boolean;
}): StepsChipState {
  if (!a.connected) return { kind: 'notConnected' };
  if (a.stepsTarget != null) return { kind: 'target', steps: a.todaySteps, target: a.stepsTarget };
  const day = a.startDate ? trackingDay(a.startDate, a.today) : 0;
  if (day >= 1 && day <= BASELINE_DAYS) return { kind: 'baseline', steps: a.todaySteps, day };
  return { kind: 'noTarget', steps: a.todaySteps };
}

/** Today's total, live (one row by date), or null when there is none. */
export function useTodaySteps(db: Db, today: string): number | null {
  return useLive(() => stepsForDay(db, today)?.steps ?? null, [db, today], ['daily_steps']);
}
