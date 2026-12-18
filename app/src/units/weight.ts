/**
 * Body weight and body measurements on the units layer (display.ts, preferences.md §3): the shapes
 * the weight screens write them in. With Show both off each reads as before.
 */
import { formatMeasure, measureParts, measureSpoken, type Units } from '@nokaru/shared';

import type { UnitPrefs } from './display';

/** A body weight (kg): "121.0 lb", or with Show both "121.0 lb (54.9 kg)". */
export const weightText = (kg: number, prefs: UnitPrefs): string => formatMeasure('bodyWeight', kg, { units: prefs.units, showBoth: prefs.showBoth });

/** A body weight in words, for a screen reader: "121 pounds", with Show both both systems. */
export const weightSpoken = (kg: number, prefs: UnitPrefs): string => measureSpoken('bodyWeight', kg, { units: prefs.units, showBoth: prefs.showBoth });

/** The figure without its unit ("121.0"), for a place that writes the unit beside it in its own style. */
export const weightFigure = (kg: number, units: Units): string => measureParts('bodyWeight', kg, { units }).main.replace(/ (lb|kg)$/, '');

/** The other system's figure with its unit ("54.9 kg") when Show both is on, else null: the muted line under a big number. */
export const weightOther = (kg: number, prefs: UnitPrefs): string | null => measureParts('bodyWeight', kg, { units: prefs.units, showBoth: prefs.showBoth }).other;

/**
 * A bare figure beside a unit already on the screen: "121.0" as today, or with Show both the full
 * "121.0 lb (54.9 kg)" (a bracket after a bare number would lose which unit is which).
 */
export const weightFigureOrBoth = (kg: number, prefs: UnitPrefs): string => (prefs.showBoth ? weightText(kg, prefs) : weightFigure(kg, prefs.units));

/** A body measurement (cm): "32.5 in", or with Show both "32.5 in (82.6 cm)". */
export const lengthText = (cm: number, prefs: UnitPrefs): string => formatMeasure('bodyLength', cm, { units: prefs.units, showBoth: prefs.showBoth });
