/**
 * The steps target at the check-in (K6; A18–A21; copy deck "Steps target").
 *
 * `applyStepsAtCheckIn` is the pure decision from the week's steps inputs (inputs.ts, read from
 * daily_steps since PR 13) through the shared `stepsBaseline` / `stepRamp`:
 * - the first check-in from week 2 with 7 or more days of data sets the baseline (A18);
 * - fewer days: `baselineShort`, nothing set, the next check-in tries again;
 * - a raise is automatic (A19), told with a one-tap "Keep {old}";
 * - a step back is an offer (A20): "Set to {n}" / "Keep {old}";
 * - medication mode never raises (the shared ramp holds `medicationMode`) but can offer a step back.
 *
 * `stepsView` is what the sheet's steps card shows: a change already recorded on the week's row
 * (or waiting in the profile patch) wins over the live decision, because once a change is applied
 * the live decision is computed from the new target and would say something else.
 *
 * Every change goes through the offline profile patch (profileSync.ts `queueProfileChange`) with
 * its `stepsChange` answer, recorded once the server has the profile. A Keep after a raise is
 * stored as the same change with `undone: true`, which also restarts the 2-week wait
 * (inputs.ts `targetHistory`: any `stepsChange` resets `weeksAtCurrentTarget`).
 */
import { stepRamp, stepsBaseline, type StepHoldReason } from '@nokaru/shared';

import type { CheckInInputs } from './inputs';

export type StepsAtCheckIn =
  | { kind: 'baselineSet'; stepsTarget: number }
  | { kind: 'baselineShort' }
  | { kind: 'raised'; from: number; to: number }
  | { kind: 'stepBackOffer'; from: number; to: number }
  | { kind: 'hold'; reason: StepHoldReason | 'noSteps' };

/** The week's steps decision. Pure: nothing is applied here. */
export function applyStepsAtCheckIn(a: { inputs: CheckInInputs['steps'] }): StepsAtCheckIn {
  const { baseline, ramp } = a.inputs;
  if (baseline) {
    const b = stepsBaseline(baseline);
    return b.status === 'ok' ? { kind: 'baselineSet', stepsTarget: b.stepsTarget } : { kind: 'baselineShort' };
  }
  if (!ramp) return { kind: 'hold', reason: 'noSteps' };
  const r = stepRamp(ramp);
  if (r.action === 'raise') return { kind: 'raised', from: r.undo.stepsTarget, to: r.stepsTarget };
  if (r.action === 'offerStepBack') return { kind: 'stepBackOffer', from: r.stepsTarget, to: r.offerStepsTarget };
  return { kind: 'hold', reason: r.reason };
}

/** The `stepsChange` a check-in row stores (shared CheckInInput). */
export interface StepsChange {
  action: string;
  from: number;
  to: number;
  undone: boolean;
}

/** The stepsChange for each kind of change made from the steps card. */
export const stepsChangeFor = {
  baseline: (to: number): StepsChange => ({ action: 'baseline', from: 0, to, undone: false }),
  raise: (from: number, to: number): StepsChange => ({ action: 'raise', from, to, undone: false }),
  keep: (from: number, to: number): StepsChange => ({ action: 'raise', from, to, undone: true }),
  stepBack: (from: number, to: number): StepsChange => ({ action: 'stepBack', from, to, undone: false }),
};

export type StepsView =
  /** `apply`: the live decision, not yet applied (the sheet applies it once). */
  | { kind: 'baselineSet'; n: number; apply: boolean }
  | { kind: 'baselineShort' }
  | { kind: 'raised'; from: number; to: number; apply: boolean }
  | { kind: 'kept'; old: number }
  | { kind: 'stepBackOffer'; from: number; to: number }
  | { kind: 'stepBackDone'; to: number }
  | { kind: 'atCap' };

/**
 * What the steps card shows. `change`: the week's steps change waiting in the profile patch, else
 * the one recorded on the week's row. An 'offer' change (the slow offer's steps option) belongs to
 * the offer card: no steps card that week.
 */
export function stepsView(live: StepsAtCheckIn, change: StepsChange | null | undefined): StepsView | null {
  if (change) {
    switch (change.action) {
      case 'baseline':
        return { kind: 'baselineSet', n: change.to, apply: false };
      case 'raise':
        return change.undone ? { kind: 'kept', old: change.from } : { kind: 'raised', from: change.from, to: change.to, apply: false };
      case 'stepBack':
        return { kind: 'stepBackDone', to: change.to };
      default:
        return null;
    }
  }
  switch (live.kind) {
    case 'baselineSet':
      return { kind: 'baselineSet', n: live.stepsTarget, apply: true };
    case 'baselineShort':
      return { kind: 'baselineShort' };
    case 'raised':
      return { kind: 'raised', from: live.from, to: live.to, apply: true };
    case 'stepBackOffer':
      return { kind: 'stepBackOffer', from: live.from, to: live.to };
    default:
      return live.reason === 'atCap' ? { kind: 'atCap' } : null;
  }
}

/**
 * The automatic changes (baseline, raise) already tried in this app run, by week and value: one
 * try each, so a refused one (400) isn't sent again every time the sheet renders or remounts. A
 * restart tries again.
 */
const tried = new Set<string>();
export function tryOnce(weekOf: string, view: { kind: string; n?: number; to?: number }): boolean {
  const key = `${weekOf}:${view.kind}:${view.n ?? view.to}`;
  if (tried.has(key)) return false;
  tried.add(key);
  return true;
}
/** Forget the tries: an account wipe (auth/accountDeviceState.ts), and tests. */
export function resetStepsTries(): void {
  tried.clear();
}
