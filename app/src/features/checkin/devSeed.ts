/**
 * Developer options › "Seed sample weeks" (__DEV__ builds only; K5 device step). Writes four
 * tracking weeks of the check-in vectors' fictional sample user (checkin-vectors.json
 * `sampleUser`: average basis, born 1968-11-23, 191 cm, start 72 kg, goal 68 kg) so this Monday is
 * a week-4 check-in, on THIS DEVICE ONLY:
 * - the rows are inserted locally with no outbox op, so sync never sends them;
 * - the profile is replaced in the local cache only (setProfile), never PUT; while the sample is
 *   here a check-in Accept is queued as a pending profile patch but never sent (profileSync.ts),
 *   so the pending state can be seen without the sample reaching the server;
 * - "Remove sample weeks" deletes exactly the rows it wrote, discards any pending profile patch
 *   (seeding refuses while one is waiting, so it can only be the sample's) and restores the
 *   cached profile.
 * The week is slow (about 0.17 % a week), with 3 of 5 protein days, a day off, one strength and
 * one bonus session: the offer, the if-then suggestion and every stat line show.
 *
 * Steps (K6): "Seed sample weeks with steps" adds a daily_steps row for each of the 28 days and a
 * starting steps target, so the week-4 check-in shows one steps state: `baseline` (no target, about
 * 6,000 a day: the baseline is set), `raise` (target 6,000, 6,500 a day: raised to 7,000 with
 * Keep 6,000) or `stepBack` (target 8,000, 5,000 a day: the step back to 7,000 is offered). The
 * rows are local only (no op) and are also registered as Health Connect sample steps
 * (`DEV_STEPS_KEY`), so readSteps and the clash merge leave them alone (PR 13); the check-in reads
 * them only because the sample weeks are here too (model.ts checkInStepsSource), and the steps
 * change they lead to is held like any other sample change.
 *
 * Guarded twice: the Developer options row only exists under __DEV__ (and is required lazily, so a
 * release bundle drops it), and these functions throw outside __DEV__.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { dateOfTrackingDay, type Profile } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import { nowIso } from '@/data/clock';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { dayOffs, mealEntries, outbox, weightEntries } from '@/data/schema';
import { DEV_STEPS_KEY, sampleStepsHere } from '@/features/health/devSample';
import { dailySteps } from '@/features/health/schema';
import { workoutSessions } from '@/features/gym/schema';
import { setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { DEV_SAMPLE_KEY } from './flags';
import { checkIns } from './schema';
import { restoreStepsAutoMarks, stepsAutoSnapshot } from './stepsTarget';
import { addDays, mondayOf } from './week';

export { DEV_SAMPLE_KEY };


interface SeedRecord {
  /** `checkIns`: answers written while the sample was here (devSample.ts noteSampleCheckIn). */
  rows: { weights: string[]; meals: string[]; dayOffs: string[]; sessions: string[]; checkIns?: string[]; steps?: string[] };
  profile: Profile | null;
  /**
   * The week markers of the automatic steps change (stepsTarget.ts) before the seed, put back on
   * Remove: a change tried while the sample was here was the sample's, like its queued patch.
   * Absent in records written before this field: Remove then clears the marker.
   */
  stepsAuto?: string | null;
}

function guard(): void {
  if (!__DEV__) throw new Error('Sample weeks are a development tool only');
}

function readRecord(): SeedRecord | null {
  try {
    const raw = Storage.getItemSync(DEV_SAMPLE_KEY);
    return raw ? (JSON.parse(raw) as SeedRecord) : null;
  } catch {
    return null;
  }
}

/** Whether sample weeks are on this device (profile changes are held, never sent, while they are). */
export function hasSampleWeeks(): boolean {
  return readRecord() !== null;
}

/** The steps states the sample weeks can show at the week-4 check-in (K6). */
export type SampleSteps = 'baseline' | 'raise' | 'stepBack';
const STEPS_PLAN: Record<SampleSteps, { stepsTarget: number | null; daily: number }> = {
  baseline: { stepsTarget: null, daily: 6040 },
  raise: { stepsTarget: 6000, daily: 6500 },
  stepBack: { stepsTarget: 8000, daily: 5000 },
};

/** The vectors' sample user, starting 4 weeks before this week's Monday. */
export function sampleProfile(current: Profile, today: string): Profile {
  return {
    ...current,
    formulaBasis: 'average',
    sex: 'average',
    birthDate: '1968-11-23',
    heightCm: 191,
    startWeightKg: 72,
    goalWeightKg: 68,
    activityLevel: 'sedentary',
    startDate: addDays(mondayOf(today), -28),
    // A set target above the floor (the computed one is 1,350), so the week-4 offer can step down
    calorieTarget: 1500,
    proteinTargetG: null,
    stepsTarget: null,
  };
}

/** Seeds the sample weeks (replacing an earlier seed). Local rows only, no ops. */
export function seedSampleWeeks(db: Db, today: string, opts: { steps?: SampleSteps } = {}): void {
  guard();
  // A real change waiting to be sent would be discarded by Remove: seed after it has synced
  if (!hasSampleWeeks() && useProfilePatch.getState().record) throw new Error('A profile change is waiting to sync. Seed after it has synced');
  removeSampleWeeks(db);
  // Their rows would be counted as the sample's and removed with it
  if (opts.steps && sampleStepsHere()) throw new Error('Remove the sample steps first (Health Connect, above)');
  const current = useProfile.getState().profile;
  if (!current) throw new Error('Sign in first: the sample keeps your units, zone and theme');
  const plan = opts.steps ? STEPS_PLAN[opts.steps] : null;
  const profile = { ...sampleProfile(current, today), ...(plan ? { stepsTarget: plan.stepsTarget } : {}) };
  const day = (n: number) => dateOfTrackingDay(profile.startDate, n);
  const at = nowIso();
  const rec: SeedRecord = { rows: { weights: [], meals: [], dayOffs: [], sessions: [] }, profile: current, stepsAuto: stepsAutoSnapshot() };

  db.transaction((tx) => {
    for (let n = 1; n <= 28; n++) {
      const date = day(n);
      // About 0.15 kg a week down, with a little day-to-day noise
      const kg = Math.round((72 - (0.15 * (n - 1)) / 7 + (n % 3 === 0 ? 0.3 : n % 3 === 1 ? -0.2 : 0)) * 1000) / 1000;
      const w = newClientId();
      tx.insert(weightEntries).values({ clientId: w, updatedAt: at, measuredAt: `${date}T07:00:00.000Z`, localDate: date, weightKg: kg, source: 'manual' }).run();
      rec.rows.weights.push(w);
      const dow = (n - 1) % 7;
      if (dow === 6) continue; // Sundays unlogged
      if (n >= 22 && dow === 5) {
        const d = newClientId();
        tx.insert(dayOffs).values({ clientId: d, updatedAt: at, localDate: date }).run();
        rec.rows.dayOffs.push(d);
        continue;
      }
      const protein = [107, 103, 85, 100, 92, 90][dow];
      const kcal = [1620, 1460, 1750, 1590, 1380, 1520][dow];
      for (const [slot, share] of [['lunch', 0.45], ['dinner', 0.55]] as const) {
        const m = newClientId();
        tx.insert(mealEntries)
          .values({
            clientId: m,
            updatedAt: at,
            eatenAt: `${date}T${slot === 'lunch' ? '12' : '18'}:30:00.000Z`,
            localDate: date,
            slot,
            description: slot === 'lunch' ? 'Sample lunch' : 'Sample dinner',
            calories: Math.round(kcal * share),
            proteinG: Math.round(protein * share),
            source: 'manual',
          })
          .run();
        rec.rows.meals.push(m);
      }
    }
    for (const [n, strength, minutes] of [
      [23, true, 10],
      [26, false, 30],
    ] as const) {
      const s = newClientId();
      const date = day(n);
      tx.insert(workoutSessions)
        .values({
          clientId: s,
          updatedAt: at,
          localDate: date,
          startedAt: `${date}T17:00:00.000Z`,
          endedAt: `${date}T18:00:00.000Z`,
          sequenceNo: 9000 + n,
          planWeek: 1,
          sets: strength ? [{ exerciseId: 'goblet-squat', swapId: null, setIndex: 0, warmup: false, weight: 40, unit: 'lb', reps: 10, done: true }] : [],
          cardio: [{ kind: 'incline_walk', minutes, inclinePct: null, speed: null }],
        })
        .run();
      rec.rows.sessions.push(s);
    }
    if (plan) {
      rec.rows.steps = [];
      for (let n = 1; n <= 28; n++) {
        const localDate = day(n);
        // A real day is never overwritten
        const taken = tx
          .select({ clientId: dailySteps.clientId })
          .from(dailySteps)
          .where(and(eq(dailySteps.localDate, localDate), isNull(dailySteps.deletedAt)))
          .get();
        if (taken) continue;
        const id = newClientId();
        tx.insert(dailySteps).values({ clientId: id, updatedAt: at, localDate, steps: plan.daily + (n % 3) * 10, source: 'health_connect' }).run();
        rec.rows.steps.push(id);
      }
    }
  });
  if (rec.rows.steps) Storage.setItemSync(DEV_STEPS_KEY, JSON.stringify({ rows: rec.rows.steps }));
  Storage.setItemSync(DEV_SAMPLE_KEY, JSON.stringify(rec));
  setProfile(profile);
}

/** Deletes exactly the seeded rows and restores the profile cached before the seed. */
export function removeSampleWeeks(db: Db): void {
  guard();
  const rec = readRecord();
  if (!rec) return;
  db.transaction((tx) => {
    if (rec.rows.weights.length) tx.delete(weightEntries).where(inArray(weightEntries.clientId, rec.rows.weights)).run();
    if (rec.rows.meals.length) tx.delete(mealEntries).where(inArray(mealEntries.clientId, rec.rows.meals)).run();
    if (rec.rows.dayOffs.length) tx.delete(dayOffs).where(inArray(dayOffs.clientId, rec.rows.dayOffs)).run();
    if (rec.rows.sessions.length) tx.delete(workoutSessions).where(inArray(workoutSessions.clientId, rec.rows.sessions)).run();
    const steps = rec.rows.steps ?? [];
    if (steps.length) {
      tx.delete(dailySteps).where(inArray(dailySteps.clientId, steps)).run();
      tx.delete(outbox).where(and(eq(outbox.entity, 'daily_steps'), inArray(outbox.clientId, steps))).run();
    }
    const answers = rec.rows.checkIns ?? [];
    if (answers.length) {
      tx.delete(checkIns).where(inArray(checkIns.clientId, answers)).run();
      // None should exist (they were local only); never leave one behind for a deleted row
      tx.delete(outbox).where(and(eq(outbox.entity, 'check_ins'), inArray(outbox.clientId, answers))).run();
    }
  });
  Storage.removeItemSync(DEV_SAMPLE_KEY);
  if (rec.rows.steps) Storage.removeItemSync(DEV_STEPS_KEY);
  // Queued while the sample was here (never sent): the sample's, not the owner's
  clearProfilePatch();
  restoreStepsAutoMarks(rec.stepsAuto ?? null);
  if (rec.profile) setProfile(rec.profile);
}
