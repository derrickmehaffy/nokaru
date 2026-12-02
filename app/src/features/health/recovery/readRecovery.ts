/**
 * Reading resting heart rate and HRV for the recovery hint (P11, design §1):
 *
 * - **Only when** the account owns the connection (canReadSteps), the hint is on, and Nokaru still
 *   holds at least one of the two reads. A revoked read is noted (the hint then says nothing).
 * - **Which nights:** the first read takes 35 (Health Connect gives 30 days before the grant); each
 *   later read goes back to the night before the last read, at least 3 and at most 35, so a strap
 *   that synced days late is still read (the P7 lesson).
 * - **Each type** comes from one app (rules.ts pickOrigin), one value per night, tied to the stored
 *   sleep night when there is one.
 * - Foreground and Sync now only, after sleep (readStepsBeforeSync). **Never logged:** no values,
 *   dates, apps or ids; an error's name only.
 */
import { localDateOf } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { canReadSteps } from '../connection';
import { hrvReadings, recoveryPermissions, restingHrReadings, zonedMidnightIso, type HcVital } from '../hc';
import { nightsBetween } from '../sleep/data';
import { minusDays, nightValues, pickOrigin, type HrNight, type SleepSpan } from './rules';
import { readRecoveryState, saveNights, setRecoveryState } from './store';

export const FIRST_READ_NIGHTS = 35;
export const MIN_REREAD_NIGHTS = 3;

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** How many nights this read covers, ending today. */
export function nightsToRead(lastReadAt: string | null, today: string, tz: string): number {
  if (!lastReadAt || !Number.isFinite(Date.parse(lastReadAt))) return FIRST_READ_NIGHTS;
  const since = daysBetween(localDateOf(new Date(lastReadAt), tz), today) + 2;
  return Math.min(FIRST_READ_NIGHTS, Math.max(MIN_REREAD_NIGHTS, since));
}

/** The stored sleep nights' spans (bed to wake), to tie readings to their night. */
function sleepSpans(db: Db, from: string, to: string): SleepSpan[] {
  try {
    return nightsBetween(db, from, to)
      .filter((n) => n.sleepStart && Number.isFinite(Date.parse(n.sleepStart)))
      .map((n) => {
        const startMs = Date.parse(n.sleepStart as string);
        return { localDate: n.localDate, startMs, endMs: startMs + (n.minutesInBed ?? n.minutesAsleep) * 60_000 };
      });
  } catch {
    return [];
  }
}

export async function readRecovery(db: Db, a: { now: Date; tz: string }): Promise<{ nights: number }> {
  if (!canReadSteps()) return { nights: 0 };
  const state = readRecoveryState();
  if (!state.on) return { nights: 0 };
  const perms = await recoveryPermissions();
  if (!perms.restingHr && !perms.hrv) {
    if (state.granted) setRecoveryState({ granted: false });
    return { nights: 0 };
  }
  try {
    const today = localDateOf(a.now, a.tz);
    const count = nightsToRead(state.lastReadAt, today, a.tz);
    const from = minusDays(today, count - 1);
    // From 18:00 the evening before the first night, as for sleep
    const startIso = new Date(Date.parse(zonedMidnightIso(minusDays(from, 1), a.tz)) + 18 * 3600_000).toISOString();
    const endIso = a.now.toISOString();
    const resting: HcVital[] = perms.restingHr ? await restingHrReadings(startIso, endIso) : [];
    const hrv: HcVital[] = perms.hrv ? await hrvReadings(startIso, endIso) : [];
    const restingOrigin = pickOrigin(resting, state.restingOrigin);
    const hrvOrigin = pickOrigin(hrv, state.hrvOrigin);
    const spans = sleepSpans(db, from, today);
    const r = restingOrigin ? nightValues(resting, restingOrigin, 'restingHr', a.tz, spans) : new Map<string, number>();
    const h = hrvOrigin ? nightValues(hrv, hrvOrigin, 'hrv', a.tz, spans) : new Map<string, number>();
    const computed: HrNight[] = [];
    for (let i = 0; i < count; i++) {
      const date = minusDays(today, i);
      const bpm = r.get(date);
      const ln = h.get(date);
      if (bpm == null && ln == null) continue;
      computed.push({ localDate: date, restingBpm: bpm ?? null, restingOrigin: bpm != null ? restingOrigin : null, hrvLn: ln ?? null, hrvOrigin: ln != null ? hrvOrigin : null });
    }
    saveNights(computed, from, today, today);
    setRecoveryState({ granted: true, restingOrigin: restingOrigin ?? state.restingOrigin, hrvOrigin: hrvOrigin ?? state.hrvOrigin, lastReadAt: a.now.toISOString() });
    return { nights: computed.length };
  } catch (e) {
    // A permission revoked mid-read or a quota: keep what's stored, try again next time. The error's name only
    console.warn('health: could not read resting heart rate', e instanceof Error ? e.name : 'error');
    return { nights: 0 };
  }
}
