/**
 * Settings › Profile (UI/UX deep dive #5): the profile fields setup asked for, editable after it.
 * Each change is one field through the offline profile patch (PATCH /api/me/profile takes any
 * subset; no server change). Targets left on auto follow at once: the app computes them from the
 * profile with the shared formula, as setup does.
 */
import { CALORIE_FLOOR, formatMeasure, measureSpoken, type FormulaBasis, type Profile } from '@nokaru/shared';

import type { ProfilePatch } from '@/state/profilePatch';
import { imperialToCm, metricToCm, weightTextToKg } from '@/state/setupDraft';

type Units = Profile['units'];

/** "160 cm", or "5 ft 3 in" in imperial (the shared module, preferences.md §3); Show both adds the other. */
export function heightText(cm: number, units: Units, showBoth = false): string {
  return formatMeasure('height', cm, { units, showBoth });
}

/** The same height in words, for a screen reader: "6 feet 3 inches", with Show both both systems. */
export const heightSpoken = (cm: number, units: Units, showBoth = false): string => measureSpoken('height', cm, { units, showBoth });

/** The typed height in `units` → cm, or null when it isn't a height setup would take. */
export function parseHeight(units: Units, typed: { cm: string; ft: string; inches: string }): number | null {
  return units === 'metric' ? metricToCm(typed.cm) : imperialToCm(typed.ft, typed.inches);
}

/** The typed goal weight in `units` → kg, or null out of range. */
export const parseGoal = (text: string, units: Units): number | null => weightTextToKg(text, units);

/** "56.0 kg" or "123.5 lb" (one decimal, the shared module); Show both adds the other. */
export const weightText = (kg: number, units: Units, showBoth = false): string => formatMeasure('bodyWeight', kg, { units, showBoth });

export interface BasisChange {
  patch: ProfilePatch;
  /** A target set by hand was under the new basis's floor: it's raised to this (the server would refuse it). */
  raisedTo: number | null;
}

/**
 * The patch for a new body basis. The calorie floor depends on the basis, and the server checks the
 * merged profile: a target set by hand under the new floor goes up to it in the same patch, and the
 * screen says so. A computed target (null) needs nothing.
 */
export function basisChange(profile: Pick<Profile, 'calorieTarget'>, basis: FormulaBasis): BasisChange {
  const floor = CALORIE_FLOOR[basis];
  const manual = profile.calorieTarget;
  if (manual !== null && manual !== undefined && manual < floor) {
    return { patch: { formulaBasis: basis, calorieTarget: floor }, raisedTo: floor };
  }
  return { patch: { formulaBasis: basis }, raisedTo: null };
}

/**
 * The save note with an optional second sentence: "Saved" gets its full stop when one follows
 * ("Saved. Your calorie target went up…", QA 2 on #754); a note that already ends in one keeps it.
 */
export function joinNote(first: string, extra?: string | null): string {
  if (!extra) return first;
  return `${/[.!?]$/.test(first) ? first : `${first}.`} ${extra}`;
}

/**
 * maintenance.md §1: the steady range's centre when switching to "Keep my weight steady" in
 * Settings: the current weight trend, else the latest weigh-in, else the start weight (setup).
 */
export function steadyCentreKg(trendKg: number | null, latestKg: number | null, startWeightKg: number): number {
  return trendKg ?? latestKg ?? startWeightKg;
}

/**
 * The profile change for a goal switch in Settings (maintenance.md §1, §2). Keeping steady sets the
 * centre and mirrors it into the goal weight. Losing sets the goal weight the user entered, below the
 * current weight. A computed calorie target follows the goal by itself; a hand-set one stays.
 */
export function goalSwitchPatch(to: 'maintain', centreKg: number): ProfilePatch;
export function goalSwitchPatch(to: 'lose', goalKg: number): ProfilePatch;
export function goalSwitchPatch(to: 'lose' | 'maintain', kg: number): ProfilePatch {
  // Losing sends the goal weight the user entered with it, in one change (QA 2 on #1066)
  return to === 'maintain' ? { goal: 'maintain', maintainWeightKg: kg, goalWeightKg: kg } : { goal: 'lose', goalWeightKg: kg };
}
