/**
 * Water amounts: stored in ml (one decimal, the contract), shown in the profile's unit: US fluid
 * ounces for imperial, ml (L from 1,000) for metric, by the shared units module. Typed amounts and
 * their prefill (`fromMl`, `amountNumber`) keep a decimal, so an edit never rounds a container.
 */
import { formatMeasure, measureSpoken, toSystem, unitLabel, type Units } from '@nokaru/shared';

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

const systemOf = (unit: WaterUnit): Units => (unit === 'oz' ? 'imperial' : 'metric');

/**
 * As shown (preferences.md §3, the shared module): "17 fl oz" (US fluid ounces, whole), "500 ml",
 * "1.9 L" from 1,000 ml; with Show both the other in brackets ("64 fl oz (1.9 L)").
 */
export const formatAmount = (ml: number, unit: WaterUnit, showBoth = false): string => formatMeasure('water', ml, { units: systemOf(unit), showBoth });

/** The figure in the system, for a "done / goal" line that writes its unit once: 64 (fl oz) or 1,893 (ml). */
export const systemFigure = (ml: number, unit: WaterUnit): string => group(toSystem('water', ml, systemOf(unit)));

/** That line's unit: "fl oz" or "ml". */
export const systemUnit = (unit: WaterUnit): string => unitLabel('water', systemOf(unit));

/** Just the number: "24", "16.9", "1,500". */
export const amountNumber = (ml: number, unit: WaterUnit): string => group(fromMl(ml, unit));

/** Spoken (the shared words): "17 fluid ounces", "500 milliliters"; with Show both, both systems. */
export const spokenAmount = (ml: number, unit: WaterUnit, showBoth = false): string => measureSpoken('water', ml, { units: systemOf(unit), showBoth });
