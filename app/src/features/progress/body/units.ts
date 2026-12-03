/** Body measurements are stored in cm and shown in the user's unit (P10), to 1 decimal. */
import type { Units } from '@nokaru/shared';

export const CM_PER_IN = 2.54;
export const bodyUnit = (units: Units) => (units === 'imperial' ? 'in' : 'cm');
/** cm → the shown unit, 1 decimal. */
export const shown = (cm: number, units: Units) => (units === 'imperial' ? Math.round((cm / CM_PER_IN) * 10) / 10 : Math.round(cm * 10) / 10).toFixed(1);
/** A typed value in the shown unit → cm. */
export const toCm = (v: number, units: Units) => (units === 'imperial' ? v * CM_PER_IN : v);
