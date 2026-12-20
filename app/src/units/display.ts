/**
 * The units display layer: the one way a screen turns a stored measurement into the words it shows
 * and a screen reader says, in the user's system, with the other in brackets when "Show both" is on.
 * The rules are the shared module's (`@nokaru/shared` units.ts, preferences.md §3), the same on the
 * web and on Claude's connector; this file only adds the user's preferences and the phone's guard.
 *
 * - The system is the profile's `units` (imperial with no profile, §3); Show both is the synced
 *   preference (features/preferences/prefs.ts `showBothUnits`, App 2's Settings row).
 * - Stored values never change: this only formats.
 * - Pace and speed show nothing for a value that isn't a finite number above 0 (standing still, no
 *   GPS yet): the shared module formats any number, so the guard is here.
 * - Charts keep one axis, in the user's system (`toSystem`, `unitLabel`); the other unit goes in
 *   tooltips and tables only.
 */
import { formatMeasure, measureSpoken, type MeasureKind, type MeasureOpts, type Units } from '@nokaru/shared';

import { showBothUnits, useShowBothUnits } from '@/features/preferences/prefs';
import { useProfile } from '@/state/profile';

/** How the user wants measurements shown. */
export interface UnitPrefs {
  units: Units;
  showBoth: boolean;
}

/** A value as shown and as said. */
export interface Shown {
  text: string;
  spoken: string;
}

/** The row's own unit and, for a lift on the open gym card, its stored figure first (§3). */
export type ShowOpts = Pick<MeasureOpts, 'storedUnit' | 'storedFirst'>;

const GUARDED: ReadonlySet<MeasureKind> = new Set(['pace', 'speed']);

/** `value` as shown and said, or null when there's nothing to show (not a number; a pace or speed of 0). */
export function show(kind: MeasureKind, value: number | null | undefined, prefs: UnitPrefs, opts: ShowOpts = {}): Shown | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (GUARDED.has(kind) && !(value > 0)) return null;
  const o: MeasureOpts = { units: prefs.units, showBoth: prefs.showBoth, ...opts };
  return { text: formatMeasure(kind, value, o), spoken: measureSpoken(kind, value, o) };
}

const UNIT_WORDS: Record<string, [string, string]> = {
  lb: ['pound', 'pounds'],
  kg: ['kilogram', 'kilograms'],
  cm: ['centimeter', 'centimeters'],
  'fl oz': ['fluid ounce', 'fluid ounces'],
  ml: ['milliliter', 'milliliters'],
  L: ['liter', 'liters'],
  // Cardio (QA 2 on #929): never "bpm" or "min" read aloud
  bpm: ['beat per minute', 'beats per minute'],
  min: ['minute', 'minutes'],
  mi: ['mile', 'miles'],
  km: ['kilometer', 'kilometers'],
};
/** "1.0" and "1" are one; trailing zeros go ("121.0" → "121", "2.50" → "2.5"). */
const spokenFigure = (n: string): string => (n.includes('.') ? n.replace(/\.?0+$/, '') : n);

/**
 * A shown text as a screen reader should hear it (the shared module's words): Show both's bracketed
 * other unit becomes ", …", and a figure's unit is said in words ("−1.8 lb (0.8 kg)" → "−1.8
 * pounds, 0.8 kilograms"). For a label built from text that has no spoken form; height ("ft", "in")
 * has its own spoken helper.
 */
export const spokenText = (text: string): string =>
  text
    .replace(/ \(([^()]+)\)/g, ', $1')
    // An estimate's "~" is said as a word (QA 2 on #930: "~70 min")
    .replace(/~(?=\d)/g, 'about ')
    .replace(/([−-]?[\d,]+(?:\.\d+)?) (fl oz|lb|kg|cm|ml|L|mi|km|bpm|min)(?![A-Za-z])/g, (_m, n: string, u: string) => {
      const f = spokenFigure(n);
      const [one, many] = UNIT_WORDS[u]!;
      return `${f} ${f.replace(/^[−-]/, '') === '1' ? one : many}`;
    });

/** The preferences now, outside React (a notification's text, a share). */
export function unitPrefsNow(): UnitPrefs {
  return { units: useProfile.getState().profile?.units ?? 'imperial', showBoth: showBothUnits() };
}

/** The preferences, re-rendering when the profile's units or Show both change. */
export function useUnitPrefs(): UnitPrefs {
  const units = useProfile((s) => s.profile?.units) ?? 'imperial';
  const showBoth = useShowBothUnits();
  return { units, showBoth };
}
