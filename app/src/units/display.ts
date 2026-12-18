/**
 * The units display layer: one place that turns a stored measurement into the words a screen shows
 * and a screen reader says, in the user's system, with the other system in brackets when "Show
 * both" is on ("185 lb (83.9 kg)"). Every screen that shows a weight, height, distance, water amount
 * or body measurement moves onto these, one area at a time.
 *
 * - Stored values never change: this only formats. Body weight is stored in kg, heights and body
 *   measurements in cm, distances in metres, water in ml. A gym weight is stored in the unit it was
 *   entered in, and its own number always comes first (plates and steppers are in that unit).
 * - With Show both off, every function's text is today's text exactly (each builds on the helper the
 *   screens use now), so moving a screen onto it changes nothing on screen.
 * - The bracketed value uses the same rounding as its own system. Spoken text names units in words
 *   and joins the two with a comma; it never reads brackets.
 * - Charts keep one axis, in the user's system: the other unit belongs in tooltips and tables only.
 *
 * Draft rules: side-session notes app1-units-display-draft.md, until Server's preferences contract.
 */
import { formatWeight as formatBodyWeight, kgToLb, lbToKg, type Units, type WeightUnit } from '@nokaru/shared';

import { distanceText } from '@/features/activity/gps/distance';
import { formatWeight as liftNumber, spokenWeight } from '@/features/gym/plan';
import { heightText } from '@/features/profile/logic';
import { cmToFtIn } from '@/state/setupDraft';
import { formatAmount, spokenAmount, unitFor } from '@/features/water/units';
import { shown as bodyShown } from '@/features/progress/body/units';

/** How the user wants measurements shown. */
export interface UnitPrefs {
  system: Units;
  /** The other system in brackets after each value. */
  showBoth: boolean;
}

/** A value as shown and as said. */
export interface Shown {
  text: string;
  spoken: string;
}

const otherSystem = (s: Units): Units => (s === 'imperial' ? 'metric' : 'imperial');
const plural = (n: string, one: string, many: string) => `${n} ${n === '1' ? one : many}`;

/** One system's value, then the other's in brackets when Show both is on. */
function withOther(p: UnitPrefs, one: (s: Units) => Shown): Shown {
  const first = one(p.system);
  if (!p.showBoth) return first;
  const second = one(otherSystem(p.system));
  return { text: `${first.text} (${second.text})`, spoken: `${first.spoken}, ${second.spoken}` };
}

/** Body weight, stored in kg: "150.4 lb", "68.2 kg" (one decimal, as everywhere today). */
export function bodyWeight(kg: number, p: UnitPrefs): Shown {
  return withOther(p, (s) => {
    const text = formatBodyWeight(kg, s);
    const n = text.replace(/ (lb|kg)$/, '');
    return { text, spoken: plural(n, s === 'imperial' ? 'pound' : 'kilogram', s === 'imperial' ? 'pounds' : 'kilograms') };
  });
}

/** Height, stored in cm: "5′ 3″", "160 cm". */
export function height(cm: number, p: UnitPrefs): Shown {
  return withOther(p, (s) => {
    const text = heightText(cm, s);
    if (s === 'metric') return { text, spoken: plural(String(Math.round(cm * 10) / 10), 'centimetre', 'centimetres') };
    const { ft, inches } = cmToFtIn(cm);
    return { text, spoken: `${plural(String(ft), 'foot', 'feet')} ${plural(String(inches), 'inch', 'inches')}` };
  });
}

/** A distance, stored in metres: "1.84 mi", "2.96 km". */
export function distance(m: number, p: UnitPrefs): Shown {
  return withOther(p, (s) => {
    const text = distanceText(m, s);
    const n = text.replace(/ (mi|km)$/, '');
    return { text, spoken: plural(n, s === 'imperial' ? 'mile' : 'kilometre', s === 'imperial' ? 'miles' : 'kilometres') };
  });
}

/** Water, stored in ml: "16.9 oz", "500 ml". */
export function water(ml: number, p: UnitPrefs): Shown {
  return withOther(p, (s) => ({ text: formatAmount(ml, unitFor(s)), spoken: spokenAmount(ml, unitFor(s)) }));
}

/** A body measurement, stored in cm: "32.5 in", "82.6 cm" (one decimal). */
export function bodyLength(cm: number, p: UnitPrefs): Shown {
  return withOther(p, (s) => {
    const n = bodyShown(cm, s);
    return s === 'imperial' ? { text: `${n} in`, spoken: plural(n, 'inch', 'inches') } : { text: `${n} cm`, spoken: plural(n, 'centimetre', 'centimetres') };
  });
}

/**
 * A gym weight in the unit it was entered in, always first ("90 lb"), never converted: plates,
 * steppers and history are in that unit. With Show both, the other unit follows, to one decimal
 * ("90 lb (40.8 kg)"). The user's own system doesn't reorder it.
 */
export function liftWeight(weight: number, unit: WeightUnit, p: Pick<UnitPrefs, 'showBoth'>): Shown {
  const first = { text: `${liftNumber(weight)} ${unit}`, spoken: spokenWeight(weight, unit) };
  if (!p.showBoth) return first;
  const otherUnit: WeightUnit = unit === 'lb' ? 'kg' : 'lb';
  const converted = Math.round((unit === 'lb' ? lbToKg(weight) : kgToLb(weight)) * 10) / 10;
  return { text: `${first.text} (${liftNumber(converted)} ${otherUnit})`, spoken: `${first.spoken}, ${spokenWeight(converted, otherUnit)}` };
}

