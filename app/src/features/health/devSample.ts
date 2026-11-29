/**
 * Whether Developer options' "Insert sample steps" rows are on this device (devSteps.ts), read
 * without importing the seed itself (so release bundles never contain it). Outside __DEV__ the
 * answer is always no. While the sample is here, readSteps leaves the table alone, so a sample
 * day is never turned into an outbox op.
 */
import Storage from 'expo-sqlite/kv-store';

/** kv key of the sample steps record (`{ rows: clientId[] }`). */
export const DEV_STEPS_KEY = 'dev.health.sampleSteps';

export function sampleStepsHere(): boolean {
  if (!__DEV__) return false;
  try {
    return Storage.getItemSync(DEV_STEPS_KEY) !== null;
  } catch {
    return false;
  }
}
