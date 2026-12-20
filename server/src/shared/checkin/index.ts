/**
 * The weekly check-in rules (docs/research/library/checkin-vectors.md, decisions A1–A32): the loss
 * rate, safety and the adaptive offer, the steps ramp, protein days, milestones and if-then plans.
 * Pure: every date and fact comes from the inputs.
 */
export { CHECKIN_CONSTANTS, MAINTAIN_CONSTANTS } from './constants';
export * from './rate';
export * from './decision';
export * from './context-tag';
export * from './steps';
export * from './progress';
export * from './plans';
