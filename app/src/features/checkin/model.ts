/**
 * The week's check-in, computed once per data change and shared by the Monday banner and the
 * sheet (K4 concern 1): local reads only, never the network.
 *
 * `buildCheckInWeek` is the pure computation: `assembleInputs`, the shared decision on the
 * **exact** rate (`decisionInput`), and this week's `checkIn` if-then event applied through
 * `ifThenReduce` (K12 concern: the "Did it stick?" questions, graduations, and whether a
 * suggestion can show). `useCheckInWeek` memoises it on (db, today, profile, data version): the
 * version moves once per coalesced change to the tables the check-in reads, so the banner and the
 * sheet mounted together still compute it once.
 */
import { useSyncExternalStore } from 'react';
import { and, eq, isNull, sql } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import {
  checkInDecision,
  goalCheckInDecision,
  goalOf,
  computeTargets,
  ifThenReduce,
  lossRate,
  proteinDayFor,
  suggestionArea,
  type GoalCheckInDecision,
  type IfThenEventRecord,
  type LossRateResult,
  type PlanArea,
  type Profile,
} from '@nokaru/shared';

import type { Db } from '@/data/db';
import { subscribeTableChanges, type TableName } from '@/data/live';
import { usePeriodDays } from '@/features/daytags/periodStore';
import { useProfileToday } from '@/features/gym/profileDate';
import { workoutSessions } from '@/features/gym/schema';
import { gyms } from '@/features/gyms/schema';
import { activeConnectedAt } from '@/features/health/connection';
import { dailyStepsSource } from '@/features/health/data';
import { sampleStepsHere } from '@/features/health/devSample';
import { useHealthState } from '@/features/health/healthState';
import { dailySteps } from '@/features/health/schema';
import { serverHasMaintenanceGoal, useAppConfig } from '@/features/appConfig/appConfig';
import { dailyTargets } from '@/features/today/logic';
import { syncState } from '@/data/schema';
import { PROFILE_SERVER_AT_KEY, useProfile } from '@/state/profile';
import { checkInHistory, findCheckIn, type CheckInRow } from './data';
import { sampleWeeksHere } from './devSample';
import { CHECKIN_UI_ENABLED, MEDICATION_MODE_ENABLED } from './flags';
import * as inputsModule from './inputs';
import type { CheckInInputs, PlanWithWords, StepsSource } from './inputs';
import { isCheckInDue } from './week';

export interface CheckInWeekModel {
  weekOf: string;
  weekNo: number;
  profile: Profile;
  medicationMode: boolean;
  /** Whether a steps source exists (Health Connect, PR 13): no steps lines without one. */
  hasSteps: boolean;
  /**
   * Whether the automatic steps change (baseline, raise) may be applied: check_ins has been pulled
   * completely since the server's profile was last stored (stepsAutoReady). Before that this week's
   * row (another device's change) may just not be here yet.
   */
  stepsAutoReady: boolean;
  /** Whether the user has a gym plan to speak of ({@link hasGymPlan}): the gym-session cue needs one. */
  hasGym: boolean;
  targets: { calories: number; proteinG: number; tdee: number; proteinDayG: number };
  inputs: CheckInInputs;
  /** The exact rate the decision used. */
  rate: LossRateResult;
  /** The same rate rounded for display (`lossRate`). */
  rateShown: LossRateResult;
  /**
   * The decision: `goalCheckInDecision` with app-config `maintenanceGoal` (maintenance.md §3), else
   * `checkInDecision`, whose answers are a subset of the goal one's.
   */
  decision: GoalCheckInDecision;
  /** Maintenance mode is on for this week's check-in: the flag, and the profile's goal is maintain. */
  maintain: boolean;
  /**
   * #1049: the eating-disorder setting held back this week's offer ({@link inputsModule.edHeldOf}).
   * The hero says so calmly.
   */
  edHeld: boolean;
  /** pauses.md §3a: a planned break is in the 3-week window, so no change is suggested (a calm line). */
  breakHeld: boolean;
  ifThen: {
    /** The plans after this week's `checkIn` event (before this week's answers). */
    plans: PlanWithWords[];
    askDidItStick: number[];
    canSuggest: boolean;
    graduated: number[];
    /** The suggestion's area (the first gap without a counted plan), or null. */
    area: PlanArea | null;
    gaps: PlanArea[];
    /** This week's `checkIn` record: always the first of the week's `ifThenEvents`. */
    checkInEvent: IfThenEventRecord;
  };
  /** This week's row (opened or answered, not completed), if any. */
  row: CheckInRow | undefined;
}

export interface CheckInWeekArgs {
  today: string;
  profile: Profile | null;
  timeZone?: string;
  /** Medication mode (S-CI3). Off in the app until phase 3 (flags.ts). */
  medicationMode?: boolean;
  /** daily_steps (checkInStepsSource); null hides every steps line. */
  steps?: StepsSource | null;
  /** App-config `maintenanceGoal` (maintenance.md §5): the goal check-in. Left out: off. */
  maintenanceGoal?: boolean;
}

/**
 * The check-in's steps input (PR 13): daily_steps, when this phone is connected to Health Connect
 * or any day is stored (another device's, or from before a revoked permission). Otherwise null, so
 * a user who never connected sees no steps lines (K5 decision 3). Null too while Developer options'
 * sample steps are on the device: a sample total must never become a steps target or a stepsChange
 * (unless the sample weeks are here too, whose changes are never sent: devSeed.ts).
 */
export function checkInStepsSource(db: Db): StepsSource | null {
  // With the sample weeks here too (the steps variants of "Seed sample weeks"), their steps count:
  // every check-in answer and profile change is then held on the device (devSeed.ts)
  if (sampleStepsHere() && !sampleWeeksHere()) return null;
  const anyDay =
    db.select({ clientId: dailySteps.clientId }).from(dailySteps).where(isNull(dailySteps.deletedAt)).limit(1).get() !== undefined;
  return activeConnectedAt() !== null || anyDay ? dailyStepsSource(db) : null;
}

/** Medication mode as the app reads it: off until its Settings toggle ships (flags.ts). */
export const medicationModeOf = (p: Profile | null): boolean => MEDICATION_MODE_ENABLED && p?.medicationMode === true;

/**
 * A gym plan to speak of (QA, PR 16 follow-up): a strength session ever logged (a done working
 * set, not deleted) or a saved gym. Without one the check-in never offers the "After my gym
 * session" cue. Two narrow EXISTS queries, never a table read.
 */
export function hasGymPlan(db: Db): boolean {
  const gym = db.select({ one: sql<number>`1` }).from(gyms).where(isNull(gyms.deletedAt)).limit(1).all();
  if (gym.length > 0) return true;
  const strength = db
    .select({ one: sql<number>`1` })
    .from(workoutSessions)
    .where(
      and(
        isNull(workoutSessions.deletedAt),
        sql`exists (select 1 from json_each(${workoutSessions.sets}) where json_extract(value, '$.done') = 1 and coalesce(json_extract(value, '$.warmup'), 0) = 0)`,
      ),
    )
    .limit(1)
    .all();
  return strength.length > 0;
}

/**
 * A completed check_ins pull (sync_state.pulledAt) no older than the server's profile on this
 * device (state/profile.ts PROFILE_SERVER_AT_KEY). One narrow read.
 */
export function stepsAutoReady(db: Db): boolean {
  const row = db.select({ pulledAt: syncState.pulledAt }).from(syncState).where(eq(syncState.entity, 'check_ins')).get();
  if (!row?.pulledAt) return false;
  let serverAt: string | null = null;
  try {
    serverAt = Storage.getItemSync(PROFILE_SERVER_AT_KEY);
  } catch {
    serverAt = null;
  }
  return serverAt === null || Date.parse(row.pulledAt) >= Date.parse(serverAt);
}

/**
 * The due week's check-in, or null: no profile, not due (before the first complete week, or
 * this week's check-in is completed), or the inputs can't be put together (logged).
 */
export function buildCheckInWeek(db: Db, a: CheckInWeekArgs): CheckInWeekModel | null {
  const profile = a.profile;
  if (!profile?.startDate) return null;
  const history = checkInHistory(db, a.timeZone ? { timeZone: a.timeZone } : {});
  const week = isCheckInDue({ today: a.today, startDate: profile.startDate, lastCompletedWeekOf: history.lastCompletedWeekOf() });
  if (!week.due) return null;
  // pauses.md §3a: a week entirely inside a planned break isn't due; nothing asks during the break
  if (inputsModule.weekInsideBreak(db, profile.startDate, week.completeWeeks)) return null;
  const basis = profile.formulaBasis ?? profile.sex;
  const daily = dailyTargets(profile, a.today);
  if (!basis || !daily) return null;
  try {
    const { tdee } = computeTargets(
      {
        formulaBasis: basis,
        birthDate: profile.birthDate,
        heightCm: profile.heightCm,
        weightKg: profile.startWeightKg,
        activityLevel: profile.activityLevel,
        goalWeightKg: profile.goalWeightKg,
        targetsVersion: profile.targetsVersion,
        // maintenance.md §2: no deficit in maintain (only ever set with app-config maintenanceGoal)
        goal: a.maintenanceGoal ? profile.goal : null,
      },
      a.today,
    );
    const medicationMode = a.medicationMode ?? false;
    const steps = a.steps ?? null;
    const inputs = inputsModule.assembleInputs(db, {
      today: a.today,
      profile: { ...profile, formulaBasis: basis },
      targets: { calories: daily.calories, proteinG: daily.proteinG, tdee },
      medicationMode,
      // No workout-plan state exists yet (K2 decision 7): no workouts gap
      planActive: false,
      history,
      steps,
    });
    const input = inputsModule.decisionInput(inputs);
    const maintain = a.maintenanceGoal === true && goalOf(profile) === 'maintain';
    const decision: GoalCheckInDecision = a.maintenanceGoal
      ? goalCheckInDecision({
          ...input,
          goal: goalOf(profile),
          maintainWeightKg: profile.maintainWeightKg ?? null,
          prevTrendKg: inputs.goalFacts.prevTrendKg,
          maintainSinceDay: inputs.goalFacts.maintainSinceDay,
        })
      : checkInDecision(input);
    // With the goal check-in its own reason says it; without, edHeldOf asks the shared rule
    const edHeld = inputsModule.edHeldOf(input, a.maintenanceGoal ? decision : undefined);
    const n = inputs.week.weekNo;
    const safetyMessage = decision.messages.length > 0;
    const checkInEvent: IfThenEventRecord = safetyMessage ? { week: n, type: 'checkIn', safetyMessage: true } : { week: n, type: 'checkIn' };
    const reduced = ifThenReduce(
      inputs.ifThen.plans,
      safetyMessage ? { week: n, type: 'checkIn', safetyMessage: true } : { week: n, type: 'checkIn' },
    );
    const words = new Map(inputs.ifThen.plans.map((p) => [p.id, { cue: p.cue, action: p.action }]));
    const plans: PlanWithWords[] = reduced.plans.map((p) => ({ ...p, ...words.get(p.id) }));
    const result = reduced.result as { askDidItStick: number[]; canSuggest: boolean; graduated: number[] };
    const counted = plans.filter((p) => p.status === 'pending' || p.status === 'active');
    const { area, gaps } = suggestionArea({ ...inputs.ifThen.area, activeAreas: counted.map((p) => p.area) });
    return {
      weekOf: week.weekOf,
      weekNo: n,
      profile,
      medicationMode,
      hasSteps: steps !== null,
      hasGym: hasGymPlan(db),
      stepsAutoReady: stepsAutoReady(db),
      targets: { calories: daily.calories, proteinG: daily.proteinG, tdee, proteinDayG: proteinDayFor(daily.proteinG) },
      inputs,
      rate: input.rate as LossRateResult,
      rateShown: lossRate(inputs.lossRate),
      decision,
      maintain,
      edHeld,
      breakHeld: inputsModule.breakHeldOf(input),
      ifThen: {
        plans,
        askDidItStick: result.askDidItStick,
        canSuggest: result.canSuggest,
        graduated: result.graduated,
        area,
        gaps,
        checkInEvent,
      },
      row: findCheckIn(db, week.weekOf),
    };
  } catch (e) {
    console.warn('checkin: could not assemble the week', e);
    return null;
  }
}

/** The tables the check-in reads: a change to any of them is a new data version. */
export const CHECKIN_TABLES: readonly TableName[] = [
  'check_ins',
  'meal_entries',
  'weight_entries',
  'day_offs',
  'workout_sessions',
  'gyms',
  'daily_steps',
  // Day tags (P15): a water-shift tag can hold the slow offer; Period is the kv store, watched below
  'day_tags',
  // A completed pull makes the automatic steps change ready (stepsAutoReady)
  'sync_state',
];

let cache: {
  db: Db;
  today: string;
  profile: Profile | null;
  version: number;
  connectedAt: string | null;
  sample: boolean;
  maintenanceGoal: boolean;
  value: CheckInWeekModel | null;
} | null = null;
let version = 0;
const versionListeners = new Set<() => void>();
let detach: (() => void) | null = null;
let scheduled = false;

function subscribeVersion(listener: () => void): () => void {
  versionListeners.add(listener);
  const bump = () => {
    if (scheduled) return;
    scheduled = true;
    // Coalesced: the writes of one synchronous run (a transaction, a sync page of many rows) are
    // one new version, announced once they are done
    void Promise.resolve().then(() => {
      scheduled = false;
      version += 1;
      for (const l of [...versionListeners]) l();
    });
  };
  if (!detach) {
    const offTables = subscribeTableChanges((table) => {
      if (CHECKIN_TABLES.includes(table as TableName)) bump();
    });
    // The Period day tag lives in a kv store on this phone, not a table (daytags/periodStore.ts)
    const offPeriod = usePeriodDays.subscribe(bump);
    detach = () => {
      offTables();
      offPeriod();
    };
  }
  return () => {
    versionListeners.delete(listener);
    if (versionListeners.size === 0 && detach) {
      detach();
      detach = null;
      // Nothing watches the tables now: a kept week could go stale, so forget it
      cache = null;
    }
  };
}
const getVersion = () => version;


/** Tests: forget the memoised week. */
export function resetCheckInWeekCache(): void {
  cache = null;
}

/** The memoised week: one computation per (db, today, profile, data version, Health Connect connection). */
export function cachedCheckInWeek(
  db: Db,
  today: string,
  profile: Profile | null,
  v: number = version,
  maintenanceGoal: boolean = serverHasMaintenanceGoal(),
): CheckInWeekModel | null {
  const connectedAt = activeConnectedAt();
  const sample = sampleStepsHere();
  if (
    cache &&
    cache.db === db &&
    cache.today === today &&
    cache.profile === profile &&
    cache.version === v &&
    cache.connectedAt === connectedAt &&
    cache.sample === sample &&
    cache.maintenanceGoal === maintenanceGoal
  ) {
    return cache.value;
  }
  const value = CHECKIN_UI_ENABLED
    ? buildCheckInWeek(db, { today, profile, medicationMode: medicationModeOf(profile), steps: checkInStepsSource(db), maintenanceGoal })
    : null;
  cache = { db, today, profile, version: v, connectedAt, sample, maintenanceGoal, value };
  return value;
}

/**
 * The due week's check-in for the profile's today, live and shared (banner and sheet). The week,
 * the due check and `weekOf` follow the profile's day, like the gym and the server (profileDate.ts);
 * only the steps rows keep the phone's days, read as stored (checkInStepsSource).
 */
export function useCheckInWeek(db: Db): CheckInWeekModel | null {
  const today = useProfileToday();
  const profile = useProfile((s) => s.profile);
  // Connecting (or a fresh install's first connect) is a new week model too
  useHealthState((s) => s.connectedAt);
  const v = useSyncExternalStore(subscribeVersion, getVersion);
  const maintenanceGoal = useAppConfig((c) => c.maintenanceGoal);
  return cachedCheckInWeek(db, today, profile, v, maintenanceGoal);
}
