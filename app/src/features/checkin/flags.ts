/**
 * The check-in UI (the Monday banner and the /checkin sheet). It shipped dark until the sheet (K5)
 * was complete, so main stayed releasable (PM ruling); K5 turned it on. Tests mock it both ways.
 */
export const CHECKIN_UI_ENABLED = true;

/**
 * Medication mode (S-CI3) is read from the profile only once its Settings toggle ships (phase 3).
 * Until then the check-in's medication branches (`safety.fast.med`, `safety.doctor.med`, no calorie
 * offer) are unreachable in the app; tests inject it.
 */
export const MEDICATION_MODE_ENABLED = false;

/**
 * kv key of the Developer options' "Seed sample weeks" (devSeed.ts, __DEV__ only). Kept here so
 * the profile write can refuse while sample data is on the device without importing the seed.
 */
export const DEV_SAMPLE_KEY = 'dev.checkin.sampleWeeks';
