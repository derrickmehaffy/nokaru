/** Pounds per kilogram is defined exactly: 1 lb = 0.45359237 kg. */
const KG_PER_LB = 0.45359237;

const round = (value: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round((value + Number.EPSILON) * f) / f;
};

export type Units = 'imperial' | 'metric';

/** Kilograms to pounds, unrounded (round only for display). */
export const kgToLb = (kg: number): number => kg / KG_PER_LB;

/**
 * Pounds to kilograms, rounded to 3 dp: what is stored. Every tenth of a pound survives the
 * round trip (`kgToLb(lbToKg(200.4))` rounds to 200.4), since 0.001 kg is under 0.0023 lb.
 */
export const lbToKg = (lb: number): number => round(lb * KG_PER_LB, 3);

/** `'200.4 lb'` or `'90.9 kg'`: one decimal, in the user's units. */
export const formatWeight = (kg: number, units: Units): string =>
  units === 'imperial' ? `${round(kgToLb(kg), 1).toFixed(1)} lb` : `${round(kg, 1).toFixed(1)} kg`;
