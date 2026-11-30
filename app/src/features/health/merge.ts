/**
 * The daily-steps clash merge (sync.ts CLASH_CARRY): two live rows for one `localDate`, from two
 * devices or an earlier install. Called as (lost, kept) in both directions (#83). The phone is
 * the only Health Connect reader, so the higher total is the fresher one: it is carried onto the
 * kept row as one update (with its source and its zone, when they differ; a higher row with no zone
 * leaves the kept row's zone alone). A lower or equal total adds nothing.
 *
 * While Developer options' sample steps are on the device (__DEV__ only), nothing is carried: a
 * sample total must never reach the server through a merge.
 */
import { sampleStepsHere } from './devSample';

type Row = Record<string, unknown>;

export function dailyStepsCarryOver(lost: Row, kept: Row): Row | null {
  if (sampleStepsHere()) return null;
  const lostSteps = typeof lost.steps === 'number' ? lost.steps : null;
  const keptSteps = typeof kept.steps === 'number' ? kept.steps : 0;
  if (lostSteps === null || lostSteps <= keptSteps) return null;
  const carry: Row = { steps: lostSteps };
  if (typeof lost.source === 'string' && lost.source !== kept.source) carry.source = lost.source;
  if (typeof lost.timeZone === 'string' && lost.timeZone !== kept.timeZone) carry.timeZone = lost.timeZone;
  return carry;
}
