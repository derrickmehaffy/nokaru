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
import { stepRamp, stepRampCapOf, stepsBaseline, type StepHoldReason } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import type { CheckInInputs } from './inputs';

export type StepsAtCheckIn =
  | { kind: 'baselineSet'; stepsTarget: number }
  | { kind: 'baselineShort' }
  | { kind: 'raised'; from: number; to: number }
  | { kind: 'stepBackOffer'; from: number; to: number }
  | { kind: 'hold'; reason: StepHoldReason | 'noSteps'; cap?: number };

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
  return r.reason === 'atCap' ? { kind: 'hold', reason: r.reason, cap: stepRampCapOf(ramp.cap) } : { kind: 'hold', reason: r.reason };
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
  | { kind: 'atCap'; cap: number };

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
      return live.reason === 'atCap' ? { kind: 'atCap', cap: live.cap ?? stepRampCapOf(null) } : null;
  }
}

/**
 * At most ONE automatic steps change (the baseline or a raise) per check-in week, on this device:
 * a device-only kv marker per week (`checkin.stepsAuto`), set once the change was queued (sent,
 * pending or refused). So a refused one (400) isn't sent again on every launch, and a restart
 * can't apply it twice. The in-memory set backs it up when kv can't be written. Cleared with the
 * account (auth/accountDeviceState.ts). The sheet also waits for a completed check_ins pull
 * (model.ts `stepsAutoReady`), so a change another device made is seen first.
 */
export const STEPS_AUTO_KEY = 'checkin.stepsAuto';
/** Weeks kept in the marker (older ones can't be due again). */
const KEEP_WEEKS = 12;
const tried = new Set<string>();

function readMarks(): string[] {
  try {
    const raw = Storage.getItemSync(STEPS_AUTO_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Whether this week's automatic steps change may still be tried. */
export function canTryAutoSteps(weekOf: string): boolean {
  return !tried.has(weekOf) && !readMarks().includes(weekOf);
}

/**
 * Whether this week's automatic change was queued on this device (the stored marker only, not this
 * run's in-flight try). With no change waiting or recorded for the week, a marked week's change
 * was refused or dropped: nothing was applied, so the sheet says nothing about it.
 */
export function autoStepsMarked(weekOf: string): boolean {
  return readMarks().includes(weekOf);
}

/** This week's automatic steps change was queued: never again for this week. */
export function markAutoSteps(weekOf: string): void {
  tried.add(weekOf);
  try {
    const weeks = [...readMarks().filter((w) => w !== weekOf), weekOf].slice(-KEEP_WEEKS);
    Storage.setItemSync(STEPS_AUTO_KEY, JSON.stringify(weeks));
  } catch (e) {
    console.warn('checkin: could not store the steps marker (kept for this run)', e);
  }
}

/** A try reached the profile patch (even one that couldn't be stored): not again this run. */
export function noteAutoStepsTried(weekOf: string): void {
  tried.add(weekOf);
}

/** A try that never reached the profile patch (another save was in flight): it may run again. */
export function forgetAutoStepsTry(weekOf: string): void {
  tried.delete(weekOf);
}

/** Forgets this run's memory only (tests: an app restart). */
export function resetStepsTries(): void {
  tried.clear();
}

/** The stored marker as it is (the dev sample keeps it to restore on Remove). */
export function stepsAutoSnapshot(): string | null {
  try {
    return Storage.getItemSync(STEPS_AUTO_KEY);
  } catch {
    return null;
  }
}

/** Puts back a snapshot (null: none was stored) and forgets this run's tries. */
export function restoreStepsAutoMarks(raw: string | null): void {
  tried.clear();
  try {
    if (raw === null) Storage.removeItemSync(STEPS_AUTO_KEY);
    else Storage.setItemSync(STEPS_AUTO_KEY, raw);
  } catch (e) {
    console.warn('checkin: could not restore the steps marker', e);
  }
}

/** Forgets the marker too: an account wipe (auth/accountDeviceState.ts). */
export function clearStepsAutoMarks(): void {
  tried.clear();
  try {
    Storage.removeItemSync(STEPS_AUTO_KEY);
  } catch {
    // nothing stored
  }
}
