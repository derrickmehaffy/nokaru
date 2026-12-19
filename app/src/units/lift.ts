/**
 * Lift weights on the units layer (preferences.md §3, "Lift weights"). A set keeps the unit it was
 * entered in; this only decides what's shown beside it.
 *
 * - The open gym card's entry rows (`storedFirst`): the stored figure first, as typed ("45 lb"), then
 *   the other unit in brackets when it differs from the user's system or with Show both.
 * - Read-only places (the review, history): the user's system first, and the stored figure in
 *   brackets whenever it differs ("20.4 kg (45 lb)"), or the other system with Show both.
 * - The stored figure is always written exactly as entered (gym `formatWeight`: "21.25 kg", never
 *   rounded); the converted one is the shared module's (one decimal, whole when whole).
 * - Show both and the system default to the user's preferences now (unitPrefsNow).
 */
import { measureParts, type WeightUnit } from '@nokaru/shared';

import { formatWeight, spokenWeight } from '@/features/gym/plan';

import { spokenText, unitPrefsNow, type UnitPrefs } from './display';

export interface LiftOpts {
  /** The open card's entry rows: the stored figure first. */
  storedFirst?: boolean;
  prefs?: UnitPrefs;
}

interface Part {
  text: string;
  spoken: string;
}

function liftParts(weight: number, unit: WeightUnit, o: LiftOpts = {}): Part[] {
  const p = o.prefs ?? unitPrefsNow();
  const stored: Part = { text: `${formatWeight(weight)} ${unit}`, spoken: spokenWeight(weight, unit) };
  const { main, other } = measureParts('lift', weight, { units: p.units, showBoth: p.showBoth, storedUnit: unit, storedFirst: o.storedFirst === true });
  // The part in the stored unit is the stored figure, written exactly; the other is the conversion
  const isStored = (t: string) => t.endsWith(` ${unit}`);
  const part = (t: string): Part => (isStored(t) ? stored : { text: t, spoken: spokenText(t) });
  // Nothing on it reads the same in either unit: the stored figure alone (QA 2 on #926: never "0 lb (0 kg)")
  if (weight === 0) return [stored];
  return other === null ? [part(main)] : [part(main), part(other)];
}

/** "45 lb", "45 lb (20.4 kg)" on the open card; "20.4 kg (45 lb)" read-only for a metric user. */
export function liftText(weight: number, unit: WeightUnit, o?: LiftOpts): string {
  const [a, b] = liftParts(weight, unit, o);
  return b ? `${a!.text} (${b.text})` : a!.text;
}

/** The same in words, for a screen reader: "45 pounds, 20.4 kilograms". */
export function liftSpoken(weight: number, unit: WeightUnit, o?: LiftOpts): string {
  return liftParts(weight, unit, o)
    .map((x) => x.spoken)
    .join(', ');
}
