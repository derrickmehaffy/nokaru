/**
 * Water amounts: stored in ml (one decimal, the contract), shown in the profile's unit: US fluid
 * ounces for imperial, ml for metric.
 */
export type WaterUnit = 'oz' | 'ml';

/** One US fluid ounce in ml. */
export const ML_PER_OZ = 29.5735;

export const unitFor = (units: 'imperial' | 'metric' | undefined | null): WaterUnit => (units === 'metric' ? 'ml' : 'oz');

/** ml to one decimal (what the contract stores). */
export const roundMl = (ml: number): number => Math.round(ml * 10) / 10;

/** An amount typed in `unit` → ml. */
export const toMl = (amount: number, unit: WaterUnit): number => roundMl(unit === 'oz' ? amount * ML_PER_OZ : amount);

/** ml → the amount in `unit`: ounces to one decimal (16.9), ml whole. */
export function fromMl(ml: number, unit: WaterUnit): number {
  return unit === 'oz' ? Math.round((ml / ML_PER_OZ) * 10) / 10 : Math.round(ml);
}

const group = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

/** "16.9 oz", "500 ml", "1,893 ml". */
export const formatAmount = (ml: number, unit: WaterUnit): string => `${group(fromMl(ml, unit))} ${unit}`;

/** Just the number: "24", "16.9", "1,500". */
export const amountNumber = (ml: number, unit: WaterUnit): string => group(fromMl(ml, unit));

/** Spoken: "16.9 ounces", "500 millilitres". */
export const spokenAmount = (ml: number, unit: WaterUnit): string => {
  const n = fromMl(ml, unit);
  return unit === 'oz' ? `${group(n)} ${n === 1 ? 'ounce' : 'ounces'}` : `${group(n)} ${n === 1 ? 'millilitre' : 'millilitres'}`;
};
