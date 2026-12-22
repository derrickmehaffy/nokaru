/**
 * Sync engine: flush (push the outbox) and pull (cursor pagination), roadmap §3.4.
 *
 * Both only run while session.role === 'Member' (Pending users get 403 on
 * every collection). `api` is apiFetch in the app, a fake server in tests.
 *
 * Crash safety: before a create goes on the wire its op gets `sentAt` (its own
 * committed write). Each op's result is applied in one transaction after the
 * response; a kill in between leaves the op in place, and the re-sent create
 * gets 409 → GET by clientId → treated as success.
 *
 * Account switches (B4): every run (flush, pull, syncAll) captures the sync epoch
 * when it starts. Before each request and before writing each response it re-checks
 * the epoch and gate(); if either changed, the pass aborts without writing. Sign-out,
 * discard and wipe go through withSyncStopped(), which bumps the epoch, aborts the
 * in-flight request (AbortSignal), waits for every running pass to settle, and holds
 * new passes off until the tables have been touched.
 */
import { serverHasAmountQuestions, serverHasBarcodeLookup, serverHasGpsDistance, serverHasGymPlates, serverHasMyFoods, serverHasReceiptPhoto, serverHasBodyMeasurements, serverHasLiftLibrary, serverHasGymRepeats, serverHasLiftImport, serverHasMcpRecipes, serverHasRecipeSource, serverHasSessionEffort, serverHasSetsPrecondition, serverHasSetupNotes, serverHasSleepNights, serverHasTrainingPlans, serverHasUserRecipes, serverHasPauses, serverHasDayTags, serverHasSupersets, serverHasEasedSets, serverHasPlanWeekReps, serverHasWarmupTemplates } from '@/features/appConfig/appConfig';
import { AHEAD_OF_SERVER, NOT_ON_SERVER_STATUSES } from './ahead';
import { and, eq, getTableColumns, isNull, ne } from 'drizzle-orm';

import { ApiError, type ApiErrorKind } from '../api/client';
import { useSession } from '../state/session';
import { beginPass, bumpOutbox, recordPass } from '../state/syncStatus';
import { now, nowIso } from './clock';
import type { Db } from './db';
import { newClientId } from './ids';
import {
  emitEnqueued,
  enqueueInTx,
  ENTITY_TABLES,
  hasPendingOps,
  listOps,
  pickColumns,
  withoutImmutable,
  type PushEntity,
} from './outbox';
import { backfillRefs, keepRefs, rekeyRefs, resolveRefs } from './refs';
import { applyPendingRekeys, recordRekey } from './rekeyMap';
import { deleteQueuedPhoto, readQueuedPhoto, sweepQueuedPhotos } from './photoFiles';
import { hasPulled } from './syncMarks';
import Storage from 'expo-sqlite/kv-store';

import { dayOffs, outbox, syncState, type EntityName } from './schema';
import { checkInCarryOver } from '../features/checkin/merge';
import { dailyStepsCarryOver } from '../features/health/merge';
import { activitySessions } from '../features/activity/schema';
import { workoutSessions, type WorkoutSet } from '../features/gym/schema';
import { keepStaleEdit } from '../features/gym/staleEdits';

/** Features register re-key follow-ups here (re-exported; it lives in rekeyMap.ts). */
export { onRekey, type RekeyHook } from './rekeyMap';

export type Api = <T = unknown>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Synced entities → Content API paths. Recipes are deliberately absent: shared
 * read-only data is fetched and cached with TanStack Query (task E2, roadmap §3.6).
 */
export const ENTITY_PATHS: Record<EntityName, string> = {
  meal_entries: 'meal-entries',
  weight_entries: 'weight-entries',
  saved_meals: 'saved-meals',
  day_offs: 'day-offs',
  gyms: 'gyms',
  workout_sessions: 'workout-sessions',
  check_ins: 'check-ins',
  daily_steps: 'daily-steps',
  water_entries: 'water-entries',
  my_foods: 'my-foods',
  activity_sessions: 'activity-sessions',
  user_recipes: 'user-recipes',
  sleep_nights: 'sleep-nights',
  body_measurements: 'body-measurements',
  kept_lifts: 'kept-lifts',
  training_plans: 'training-plans',
  pauses: 'pauses',
  day_tags: 'day-tags',
  warmup_templates: 'warmup-templates',
};
/**
 * Gyms before sessions: a session's gymId names a gym, so the gym is here when it lands.
 * Check-ins last: a check-in reviews the week the other entities hold (daily steps included).
 */
export const PULL_ENTITIES: readonly EntityName[] = [
  'meal_entries',
  'weight_entries',
  'saved_meals',
  'day_offs',
  'gyms',
  'workout_sessions',
  'daily_steps',
  'water_entries',
  'my_foods',
  'activity_sessions',
  'user_recipes',
  'sleep_nights',
  'body_measurements',
  'kept_lifts',
  'training_plans',
  'pauses',
  'day_tags',
  'warmup_templates',
  'check_ins',
];
/**
 * Types the app ships before the server has them (a draft contract): while their path answers 404
 * the type doesn't exist yet. A create stays pending (backoff, no failure) and the pull is skipped
 * quietly, so nothing is lost and nothing is reported; once the server lands they sync. Water
 * entries (docs/contracts/water.md, draft) until the server builds `water-entries`.
 */
export { AHEAD_OF_SERVER } from './ahead';

/**
 * Entities a server has only when it announces a flag: until then they aren't pulled at all, and
 * their queued ops stay pending, unsent and untouched (an older server would answer 404 to every
 * request). Kept apart from AHEAD_OF_SERVER, which still covers a server that announces the flag
 * but answers 404 anyway.
 *  - `user_recipes`: app-config `userRecipes` (user-recipes.md §7; QA 2: a 1.4 server got a 404
 *    pull on every sync).
 *  - `sleep_nights`: app-config `sleepNights` (sleep.md §5).
 *  - `body_measurements`: app-config `bodyMeasurements` (body-measurements.md, P10).
 *  - `kept_lifts`: app-config `liftLibrary` (gym.md "Kept lifts").
 *  - `training_plans`: app-config `trainingPlans` (training-plans.md §7).
 *  - `pauses`: app-config `pauses` (pauses.md §1, #981).
 *  - `day_tags`: app-config `dayTags` (day-tags.md, P15).
 *  - `warmup_templates`: app-config `warmupTemplates` (warmup-templates.md §3, #976).
 */
const ENTITY_FLAGS: Partial<Record<EntityName, () => boolean>> = {
  user_recipes: serverHasUserRecipes,
  sleep_nights: serverHasSleepNights,
  body_measurements: serverHasBodyMeasurements,
  kept_lifts: serverHasLiftLibrary,
  training_plans: serverHasTrainingPlans,
  pauses: serverHasPauses,
  day_tags: serverHasDayTags,
  warmup_templates: serverHasWarmupTemplates,
};
/** The server doesn't announce this entity: no request for it now. */
export const entityOff = (entity: EntityName): boolean => {
  const on = ENTITY_FLAGS[entity];
  return on !== undefined && !on();
};

/**
 * A server without the type's route: Strapi answers 404, or 405 when another route shares the
 * path (seen on a real server: POST → 405, Allow: HEAD, GET), and a proxy may say 501.
 */
const NOT_ON_SERVER: ReadonlySet<number> = new Set(NOT_ON_SERVER_STATUSES);
export const notOnServer = (entity: string, e: unknown): boolean =>
  AHEAD_OF_SERVER.has(entity as EntityName) && e instanceof ApiError && e.status !== undefined && NOT_ON_SERVER.has(e.status);

/** Keyset page size: pagination[limit] (the server guarantees maxLimit ≥ 200). */
export const PULL_PAGE_SIZE = 200;

/**
 * Local columns the server doesn't have. They are never requested in `fields[]`, never
 * sent in bodies (the server answers 400 "Invalid key" for unknown attributes), and a
 * pulled or acked row never overwrites them.
 *  - session `gymClientId`: device-only for good (refs.ts REF_KEEP_COLUMNS, backfill).
 */
export const LOCAL_ONLY_FIELDS: Partial<Record<EntityName, readonly string[]>> = {
  workout_sessions: ['gymClientId'],
};

/**
 * `fields[]` sent on every request (roadmap §3.6): exactly the attributes the
 * local table stores — derived from the drizzle columns so it cannot drift —
 * minus LOCAL_ONLY_FIELDS. Never `populate`.
 */
export const ENTITY_FIELDS: Record<EntityName, readonly string[]> = Object.fromEntries(
  (Object.keys(ENTITY_PATHS) as EntityName[]).map((e) => [
    e,
    Object.keys(getTableColumns(ENTITY_TABLES[e])).filter((c) => !LOCAL_ONLY_FIELDS[e]?.includes(c)),
  ]),
) as unknown as Record<EntityName, readonly string[]>;

/**
 * Columns the app stores but sends and requests only while the server announces them (an app-config
 * flag): an older or self-hosted server would refuse the unknown key in a body or in `fields[]`.
 * Off, the key is left out of both (never sent as null), and a pull without it keeps the local
 * value (pickColumns takes only the keys a row has). Turning a flag on changes `fields[]`, so the
 * next pull reads every row again (resetCursorIfFieldsChanged).
 *  - gym `plates`: app-config `gymPlates` (gym.md "Plates").
 *  - gym `setupNotes`: app-config `setupNotes` (gym.md "Setup notes").
 *  - meal `photoKind`: app-config `receiptPhoto` (photo.md, "Receipt photos"). Accepted (QA 1): a
 *    receipt meal saved with the flag on but sent after it went off (a server switch or downgrade
 *    in between) is created without `photoKind`: kept as a photo meal, only the mark is lost.
 *  - workout `distanceSource`: app-config `gpsDistance` (activity.md §1a).
 *  - gym session `repeatOf`, `routineId`, `routineName`: app-config `gymRepeats` (gym-repeats.md §6).
 *    A repeat saved while the flag is off keeps `repeatOf` on this phone only: its create goes
 *    without it, and a later flag-on doesn't re-send it (the server then shows a plain session).
 */
const FLAGGED_FIELDS: Partial<Record<EntityName, Readonly<Record<string, () => boolean>>>> = {
  gyms: { plates: serverHasGymPlates, setupNotes: serverHasSetupNotes },
  meal_entries: { photoKind: serverHasReceiptPhoto },
  // Not local columns: the server keeps them through edits that omit them (foods-barcode.md §4)
  my_foods: { barcode: serverHasBarcodeLookup, dataSource: serverHasBarcodeLookup },
  // distanceSource: GPS distance (activity.md §1a); effort: a session's rating (session-effort.md §3);
  // repeatOf, routineId, routineName: a repeat or routine session (gym-repeats.md §4, §6).
  // A pull without a key keeps the local value
  // setsRev (read) and ifSetsRev (sent): Edit sets' precondition (gym.md workout-sessions), app-config setsPrecondition
  workout_sessions: {
    effort: serverHasSessionEffort,
    repeatOf: serverHasGymRepeats,
    supersets: serverHasSupersets,
    importedFrom: serverHasLiftImport,
    routineId: serverHasGymRepeats,
    routineName: serverHasGymRepeats,
    setsRev: serverHasSetsPrecondition,
    ifSetsRev: serverHasSetsPrecondition,
    // A custom plan's session (training-plans.md §5): its plan, day, revision and week, set together
    planId: serverHasTrainingPlans,
    planDay: serverHasTrainingPlans,
    planRevision: serverHasTrainingPlans,
    planWeekNo: serverHasTrainingPlans,
  },
  activity_sessions: { distanceSource: serverHasGpsDistance, effort: serverHasSessionEffort },
  // Source: where a recipe came from (recipe-import.md §1). Off, a recipe keeps its Source on this phone only.
  // addedBy: Claude added it (mcp-recipes.md §4); a server without the tools refuses the key in fields[]
  // The plan's lighter-week load (plan-week-values.md §3): an older server's schema strips it silently
  training_plans: { lighterLoadPct: serverHasPlanWeekReps },
  user_recipes: { source: serverHasRecipeSource, addedBy: () => serverHasUserRecipes() && serverHasMcpRecipes() },
};
const flaggedOff = (entity: EntityName, key: string): boolean => {
  const on = FLAGGED_FIELDS[entity]?.[key];
  return on !== undefined && !on();
};

/** The `fields[]` a request sends now: ENTITY_FIELDS without the flagged fields the server hasn't announced. */
export const requestFields = (entity: EntityName): readonly string[] => ENTITY_FIELDS[entity].filter((f) => !flaggedOff(entity, f));

/** A push body without the local-only keys. */
function serverData(entity: EntityName, data: Record<string, unknown>): Record<string, unknown> {
  const localOnly = LOCAL_ONLY_FIELDS[entity];
  if (!localOnly && !(PHOTO_FILE in data)) return data;
  const out = { ...data };
  for (const k of localOnly ?? []) delete out[k];
  // The queued photo's local path: the photo itself goes as the request's image, never in data
  delete out[PHOTO_FILE];
  return out;
}

/**
 * What goes out for a push: serverData, plus meal items' My foods fields (my-foods.md §3, §6):
 * `perServing` is server-owned and never sent; `food` and `nutrients` only to a server that
 * announces `myFoods` (an older one would drop them, or a stricter one refuse them).
 */
export function pushData(entity: EntityName, data: Record<string, unknown>): Record<string, unknown> {
  let out = serverData(entity, data);
  // A session's setsRev is the server's (gym.md workout-sessions): read, never sent
  // importedFrom is write-once, by the import endpoint only (#955): never on a sync write
  if (entity === 'workout_sessions' && ('setsRev' in out || 'importedFrom' in out)) {
    out = { ...out };
    delete out.setsRev;
    delete out.importedFrom;
  }
  // A set's `eased` goes only to a server that keeps it (eased-sets.md §6: easedSets); an older one's
  // set schema would refuse the key
  if (entity === 'workout_sessions' && Array.isArray(out.sets) && !serverHasEasedSets() && (out.sets as Record<string, unknown>[]).some((s) => s && 'eased' in s)) {
    out = { ...out, sets: (out.sets as Record<string, unknown>[]).map((s) => {
      if (!s || !('eased' in s)) return s;
      const { eased: _e, ...rest } = s;
      return rest;
    }) };
  }
  // A plan's revision is the server's (training-plans.md §2): a template start keeps 1 on the local
  // row only, and never sends it
  if (entity === 'training_plans' && 'revision' in out) {
    out = { ...out };
    delete out.revision;
  }
  const flagged = FLAGGED_FIELDS[entity];
  if (flagged && Object.keys(flagged).some((k) => k in out && flaggedOff(entity, k))) {
    out = { ...out };
    for (const k of Object.keys(flagged)) if (flaggedOff(entity, k)) delete out[k];
  }
  if (entity !== 'meal_entries' || !Array.isArray(out.items)) return out;
  const myFoods = serverHasMyFoods();
  const amountQuestions = serverHasAmountQuestions();
  out.items = (out.items as Record<string, unknown>[]).map((it) => {
    if (!it || typeof it !== 'object') return it;
    // amountGuess (portion-questions.md §3) only to a server that announces amountQuestions
    // `corrected` is the server's alone (food-memory.md §4): never sent, whatever a row holds
    const { perServing: _p, corrected: _c, food, nutrients, amountGuess, ...rest } = it;
    const guess = amountQuestions && amountGuess !== undefined ? { amountGuess } : {};
    return myFoods ? { ...rest, ...(food != null ? { food } : {}), ...(nutrients != null ? { nutrients } : {}), ...guess } : { ...rest, ...guess };
  });
  return out;
}

/**
 * A meal queued with its photo while offline (camera contract): the create's payload holds the
 * photo's local file (data/photoFiles.ts), and is sent as `POST /api/meal-entries/photo`
 * (multipart, `mode=meal`), so the server estimates it from the photo and keeps a thumbnail.
 */
export const PHOTO_FILE = 'photoFile';
/** A photo create waits on the model: as long as a preview read (features/meal/labelPhoto.ts). */
const PHOTO_TIMEOUT_MS = 60_000;

function photoCreateBody(o: OpRow, jpeg: Uint8Array): FormData {
  const form = new FormData();
  form.append('mode', 'meal');
  // As a JSON push would send it (#319's pushData: no perServing; food and nutrients only with myFoods)
  form.append('data', json({ clientId: o.clientId, ...pushData('meal_entries', o.payload) }));
  // expo/fetch sends a part with name, type and bytes() as a file (#277)
  form.append('image', { name: 'meal.jpg', type: 'image/jpeg', bytes: async () => jpeg } as unknown as Blob);
  return form;
}

type Params = [string, string][];
const fieldParams = (entity: EntityName): Params => requestFields(entity).map((f, i) => [`fields[${i}]`, f]);
const encode = (params: Params) =>
  params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
export const MAX_BACKOFF_MS = 300_000;

/**
 * Iteration guards (resource safety): a loop that should end on its own stops instead
 * of spinning. One flush runs at most this many op sends, then returns
 * `stoppedBy: 'limit'` (what ran is committed; syncAll re-arms for the rest). One pull
 * runs at most this many pages (200 000 rows), then throws SyncLoopGuardError.
 */
export const MAX_FLUSH_STEPS = 1000;
export const MAX_PULL_PAGES = 1000;
const loopLimits = { flush: MAX_FLUSH_STEPS, pull: MAX_PULL_PAGES };

/** Tests: lower the iteration guards (null restores the defaults). */
export function setLoopLimitsForTests(limits: Partial<typeof loopLimits> | null): void {
  loopLimits.flush = limits?.flush ?? MAX_FLUSH_STEPS;
  loopLimits.pull = limits?.pull ?? MAX_PULL_PAGES;
}

/** Thrown when an iteration guard trips: a bug (or an absurd queue), never a normal stop. */
export class SyncLoopGuardError extends Error {
  constructor(what: string, limit: number) {
    super(`sync: ${what} exceeded ${limit} iterations`);
    this.name = 'SyncLoopGuardError';
  }
}

/** Server-owned meal fields: a null in our payload never "disagrees" with the server's value. */
const SERVER_COMPUTED: Partial<Record<EntityName, readonly string[]>> = {
  meal_entries: ['calories', 'proteinG', 'items'],
  // A recipe saved without numbers gets them from the estimator (user-recipes.md §3)
  user_recipes: ['caloriesPerServing', 'proteinPerServing'],
};
/** Never re-sent after a 409: the server alone sets these (contract: ignored on writes). */
const SERVER_OWNED: Partial<Record<EntityName, readonly string[]>> = {
  meal_entries: ['estimateStatus', 'estimateError', 'notes'],
  user_recipes: ['estimate', 'addedBy'],
};

export interface FlushResult {
  /** Ops acknowledged by the server in this run (a 409 resolved by GET counts). */
  sent: number;
  /** Ops still in the outbox afterwards. */
  remaining: number;
  /**
   * Why the run stopped early, if it did. 'not_member' / 'expired' = gated
   * (role isn't Member, or the session got a 401 and hasn't signed in again): nothing sent.
   * Also set when the gate closes mid-run. 'aborted' = stopSync/withSyncStopped
   * (sign-out, account discard, wipe) cancelled the run; nothing after that was written.
   * 'limit' = the flush hit MAX_FLUSH_STEPS op sends; what ran is committed, and syncAll
   * still pulls and re-arms one more run for the rest.
   */
  stoppedBy?: ApiErrorKind | 'not_member' | 'expired' | 'aborted' | 'limit';
}

export interface SyncOptions {
  /** 403 with a token: the caller re-fetches /api/me (never signs out). */
  onForbidden?: () => void;
}

type ServerEntity = Record<string, unknown> & { documentId: string; updatedAt: string; clientId?: string };
interface One {
  data: ServerEntity;
}
interface Many {
  data: ServerEntity[];
}
type OpRow = ReturnType<typeof listOps>[number];

/** min(2^attempts s, 5 min). */
export function backoffMs(attempts: number): number {
  return Math.min(2 ** attempts * 1000, MAX_BACKOFF_MS);
}

/** Why sync may not run right now, or null when it may. */
function gate(): 'not_member' | 'expired' | null {
  const { role, expired } = useSession.getState();
  if (role !== 'Member') return 'not_member';
  if (expired) return 'expired';
  return null;
}
// ---------------------------------------------------------------------------
// Owner epoch: cancelling sync across sign-out / account switch

/** Bumped by stopSync: a run from an older epoch must not send or write anything. */
let epoch = 0;
/** >0 while withSyncStopped runs its callback: new runs abort at once. */
let holds = 0;
let controller = new AbortController();
/** Every flush / pull / syncAll run that hasn't settled yet. */
const running = new Set<Promise<unknown>>();

/** Thrown at a checkpoint when the run may no longer touch the network or the tables. */
class SyncAborted extends Error {
  constructor(readonly reason: 'aborted' | 'not_member' | 'expired') {
    super(`sync ${reason}`);
    this.name = 'SyncAborted';
  }
}

interface Run {
  epoch: number;
  signal: AbortSignal;
}

function startRun(): Run {
  return { epoch, signal: controller.signal };
}

/** Throws SyncAborted when the run's owner changed (epoch / hold) or the gate closed. */
function checkpoint(run: Run): void {
  if (holds > 0 || run.epoch !== epoch) throw new SyncAborted('aborted');
  const g = gate();
  if (g) throw new SyncAborted(g);
}

/** A request with checkpoints before it goes out and before its result (or error) is used. */
async function call<T>(run: Run, api: Api, path: string, init: RequestInit = {}): Promise<T> {
  checkpoint(run);
  let res: T;
  try {
    res = await api<T>(path, { ...init, signal: run.signal });
  } catch (e) {
    checkpoint(run); // an error after an abort is the abort, not the op's fault
    throw e;
  }
  checkpoint(run);
  return res;
}

function track<T>(p: Promise<T>): Promise<T> {
  running.add(p);
  const done = () => void running.delete(p);
  p.then(done, done);
  return p;
}

/** `api` with the run's checkpoints around every request (see call). */
function guardedApi(run: Run, api: Api): Api {
  return <T,>(path: string, init?: RequestInit) => call<T>(run, api, path, init);
}

/**
 * Runs `fn` as a sync run: its requests are guarded like the flush's (gate, epoch, abort), and
 * withSyncStopped waits for it. Resolves null when the run was stopped or gated. For a write that
 * isn't an outbox op but must stop with sync (the pending profile patch, state/profilePatch.ts).
 */
export function runGuarded<T>(api: Api, fn: (guarded: Api) => Promise<T>): Promise<T | null> {
  const run = startRun();
  return track(
    (async () => {
      try {
        checkpoint(run);
        return await fn(guardedApi(run, api));
      } catch (e) {
        if (e instanceof SyncAborted) return null;
        throw e;
      }
    })(),
  );
}

/**
 * A step every sync pass runs before the outbox flush, in the same guarded run. The app registers
 * the pending profile patch (data/useSyncTriggers.ts); its errors never block the outbox.
 */
export type BeforeFlush = (db: Db, api: Api, opts: SyncOptions) => Promise<unknown>;
let beforeFlush: BeforeFlush | null = null;

export function setBeforeFlush(step: BeforeFlush | null): void {
  beforeFlush = step;
}

/**
 * Cancels sync: in-flight requests are aborted, running passes stop at their next
 * checkpoint without writing, and this resolves once every one has settled.
 * New passes started afterwards run normally (use withSyncStopped to hold them off).
 */
export async function stopSync(): Promise<void> {
  epoch++;
  controller.abort();
  controller = new AbortController();
  await Promise.allSettled([...running]);
}

/**
 * Runs `fn` with sync stopped and held off: no pass is running while it runs, and
 * any pass started meanwhile aborts at once. For sign-out, discard and wipe.
 */
export async function withSyncStopped<T>(fn: () => T | Promise<T>): Promise<T> {
  holds++;
  try {
    await stopSync();
    return await fn();
  } finally {
    holds--;
  }
}

const json = (v: unknown) => JSON.stringify(v);

/**
 * JSON with object keys sorted at every level, so two values compare by content and not
 * by key order. The server's JSON columns (Postgres jsonb) don't keep our key order, so a
 * plain JSON.stringify would see a pulled `equipment` as changed and send it back.
 */
export function canonicalJson(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(o)
          .filter((k) => o[k] !== undefined)
          .sort()
          .map((k) => [k, norm(o[k])]),
      );
    }
    return x;
  };
  return JSON.stringify(norm(v));
}
const opKey = (o: { entity: string; clientId: string }) => `${o.entity}:${o.clientId}`;

// ---------------------------------------------------------------------------
// Applying server rows locally (shared by flush acks and pull)

/**
 * Live-unique natural keys (see the partial unique indexes in schema.ts and
 * features/checkin/schema.ts). A live server row can clash with a different live local
 * row on these.
 */
type KeyColumn = 'localDate' | 'externalId' | 'weekOf' | 'hcRecordId' | 'exerciseId' | 'tag';
const NATURAL_KEY: Partial<Record<EntityName, KeyColumn | readonly KeyColumn[]>> = {
  day_offs: 'localDate',
  weight_entries: 'externalId',
  check_ins: 'weekOf',
  daily_steps: 'localDate',
  // One live row per Health Connect record (docs/contracts/activity.md §1); merges: activityClash
  activity_sessions: 'hcRecordId',
  // One live row per night (sleep.md §1): a 409 already_exists is adopted; the next re-read updates it
  sleep_nights: 'localDate',
  // One live row per day (body-measurements.md §1): a 409 already_exists is adopted
  body_measurements: 'localDate',
  // One live row per lift (gym.md "Kept lifts"): a 409 already_exists is adopted
  kept_lifts: 'exerciseId',
  // One live row per day and tag (day-tags.md §1): a 409 already_exists is adopted
  day_tags: ['localDate', 'tag'],
  // One live row per lift (warmup-templates.md §2): a 409 already_exists is adopted
  warmup_templates: 'exerciseId',
};

type Row = Record<string, unknown>;
/**
 * What the losing row carries over onto the kept row, as one update op (null: nothing). Called
 * as (lost, kept) in both directions: a local rival losing to the pulled row, or the pulled row
 * losing to a lower-documentId rival (#83).
 *  - day-offs: the lost note fills the kept row's empty note;
 *  - check-ins: the lost row's answers the kept row lacks and its if-then events not on the
 *    kept row (features/checkin/merge.ts);
 *  - daily steps: the lost row's total when it is higher (features/health/merge.ts).
 */
const CLASH_CARRY: Partial<Record<EntityName, (lost: Row, kept: Row) => Row | null>> = {
  // The losing note fills the kept row's empty note (fill-only, #83): the same rule whichever
  // row is local, so two devices never flip it back and forth.
  day_offs: (lost, kept) =>
    typeof lost.note === 'string' && lost.note !== '' && (kept.note == null || kept.note === '') ? { note: lost.note } : null,
  check_ins: checkInCarryOver,
  daily_steps: dailyStepsCarryOver,
};

type Clash =
  | { kind: 'none' }
  /**
   * A live local rival was removed in favour of the server row (dropped if never sent,
   * else tombstoned with a delete op). `carry`: an update to put on the server row.
   */
  | { kind: 'serverKept'; carry: Row | null }
  /**
   * The local rival is on the server too and has the lower documentId: it is kept on every
   * device, and the pulled row is stored tombstoned with its delete queued. `carry`: what
   * the pulled row adds to the rival (CLASH_CARRY), sent as one update.
   */
  | { kind: 'rivalKept'; rivalClientId: string; carry: Row | null };

/**
 * Natural-key clash: the server has no uniqueness on day-offs.localDate,
 * weight-entries.externalId, check-ins.weekOf (until server #84) or daily-steps.localDate, and the app merges
 * clashes on its side (docs/contracts/sync.md, Writes). For a live local rival with the
 * same key and a different clientId:
 *  - when both rows are on the server, the one with the lower documentId is kept, the same
 *    choice on every device (two devices pulling each other's row in crossed order would
 *    otherwise each delete the row they keep, leaving none); else the server row is kept;
 *  - what the losing row holds that the kept row lacks (CLASH_CARRY, the same rule in both
 *    directions) is carried over as one update op on the kept row;
 *  - the rival is removed: if it was never sent (no documentId, no create with
 *    sentAt) its row and ops are dropped; otherwise it is tombstoned locally and its
 *    delete enqueued (appended after its create when that has sentAt), so the server
 *    converges on the single kept row.
 * Idempotent: the rival is gone (or tombstoned) afterwards, so the clash never fires twice.
 */
function resolveNaturalKeyClash(db: Db, entity: EntityName, srv: ServerEntity, clientId: string): Clash {
  const key = NATURAL_KEY[entity];
  if (!key || srv.deletedAt) return { kind: 'none' };
  // One column, or several (day tags: localDate and tag); every one must be set
  const keys: readonly KeyColumn[] = typeof key === 'string' ? [key] : key;
  if (keys.some((k) => srv[k] == null)) return { kind: 'none' };
  const value = keys.map((k) => String(srv[k])).join('|');
  // Typed as one of the tables: every synced table has clientId and deletedAt.
  const table = ENTITY_TABLES[entity] as typeof dayOffs;
  const columns = getTableColumns(ENTITY_TABLES[entity]) as Record<string, unknown>;
  const rival = db
    .select()
    .from(table)
    .where(and(...keys.map((k) => eq(columns[k] as typeof dayOffs.localDate, srv[k] as string)), isNull(table.deletedAt), ne(table.clientId, clientId)))
    .get() as (Row & { clientId: string; documentId: string | null }) | undefined;
  if (!rival) return { kind: 'none' };

  if (entity === 'activity_sessions') {
    const decided = activityClash(db, srv, rival, value as string);
    if (decided) return decided;
  }

  // Both rows are on the server: keep the lower documentId, the same choice on every device,
  // so two devices pulling each other's row in crossed order can't each delete the one they
  // keep (docs/contracts/sync.md; the clash is otherwise decided by which row is local).
  if (rival.documentId && rival.documentId < srv.documentId) {
    return { kind: 'rivalKept', rivalClientId: rival.clientId, carry: CLASH_CARRY[entity]?.(srv, rival) ?? null };
  }

  removeRival(db, entity, rival);
  return { kind: 'serverKept', carry: CLASH_CARRY[entity]?.(rival, srv) ?? null };
}

/** The losing local row goes: dropped with its ops if it never reached the server, else tombstoned everywhere. */
function removeRival(db: Db, entity: EntityName, rival: { clientId: string; documentId: string | null }): void {
  const table = ENTITY_TABLES[entity] as typeof dayOffs;
  const rivalOps = db
    .select()
    .from(outbox)
    .where(and(eq(outbox.entity, entity), eq(outbox.clientId, rival.clientId)))
    .all();
  if (!rival.documentId && !rivalOps.some((o) => o.sentAt)) {
    db.delete(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, rival.clientId)))
      .run();
    db.delete(table).where(eq(table.clientId, rival.clientId)).run();
  } else {
    // It may be on the server: never hard-delete it; tombstone it everywhere.
    enqueueInTx(db, { entity: entity as PushEntity, clientId: rival.clientId, op: 'delete' });
  }
}

/**
 * Two live activity rows hold one Health Connect record (docs/contracts/activity.md §3). A Nokaru
 * workout always beats an import (never the documentId tiebreak, which could delete a workout):
 *  - a local Nokaru workout (merging the record) and a pulled import row: the import row is
 *    stored tombstoned with its delete queued, and the merge goes ahead;
 *  - a pulled Nokaru workout (another phone merged the record into it) and a local Nokaru
 *    workout merging it too: ours drops the merge (its hcRecordId and hcOrigin), keeping its
 *    own numbers, and both workouts stay;
 *  - a pulled Nokaru workout and a local import row: the import row goes;
 * Two imports fall through to the generic rule (one kept on every device).
 */
function activityClash(db: Db, srv: ServerEntity, rival: Row & { clientId: string; documentId: string | null }, recordId: string): Clash | null {
  const ours = rival.source;
  const theirs = srv.source;
  if (ours === 'nokaru' && theirs === 'health_connect') return { kind: 'rivalKept', rivalClientId: rival.clientId, carry: null };
  if (ours === 'nokaru' && theirs === 'nokaru') {
    dropActivityMerge(db, rival.clientId, recordId);
    return { kind: 'none' };
  }
  if (ours === 'health_connect' && theirs === 'nokaru') {
    removeRival(db, 'activity_sessions', rival);
    return { kind: 'serverKept', carry: null };
  }
  return null;
}

const MERGE_KEYS = ['hcRecordId', 'hcOrigin'] as const;

/** Takes a merge back on one Nokaru workout: its hcRecordId/hcOrigin locally and in its queued ops. */
function dropActivityMerge(db: Db, clientId: string, recordId: string): void {
  db.update(activitySessions)
    .set({ hcRecordId: null, hcOrigin: null })
    .where(and(eq(activitySessions.clientId, clientId), eq(activitySessions.hcRecordId, recordId)))
    .run();
  const ops = db
    .select()
    .from(outbox)
    .where(and(eq(outbox.entity, 'activity_sessions'), eq(outbox.clientId, clientId)))
    .all();
  for (const o of ops) {
    if (o.op === 'delete' || o.payload?.hcRecordId !== recordId) continue;
    const payload = { ...o.payload };
    for (const k of MERGE_KEYS) delete payload[k];
    if (o.op === 'update' && Object.keys(payload).length === 0) db.delete(outbox).where(eq(outbox.id, o.id)).run();
    else db.update(outbox).set({ payload }).where(eq(outbox.id, o.id)).run();
  }
}

/**
 * A create the server already holds under our clientId (a 409 we resolved, or a pull
 * that brought the row): it is settled like an ack. What the server lacks of our payload
 * (edits coalesced into the create after it was sent) is left as an update, pending and
 * re-armed if the create had failed; with nothing left the op is dropped. Returns true
 * when an update remains.
 */
function settleCreate(tx: Db, entity: PushEntity, op: OpRow, srv: ServerEntity): boolean {
  const rest = diffKeys(withoutImmutable(op.payload), srv, { ignoreNullFor: SERVER_COMPUTED[entity] });
  for (const k of SERVER_OWNED[entity] ?? []) delete rest[k];
  if (Object.keys(rest).length === 0) {
    tx.delete(outbox).where(eq(outbox.id, op.id)).run();
    return false;
  }
  tx.update(outbox)
    .set({ op: 'update', payload: rest, status: 'pending', failedAt: null, issues: null, nextAttemptAt: null })
    .where(eq(outbox.id, op.id))
    .run();
  return true;
}

/**
 * Upsert a server row into the local table: match by documentId, else by
 * clientId (falling back to documentId if a row has none). If the local row has
 * pending ops its fields are left alone (unsynced local edits win until
 * flushed), but a missing documentId is still recorded. Live natural-key
 * clashes are merged first (resolveNaturalKeyClash).
 *
 * A live server row with the local row's own clientId whose create op is still queued
 * (pending, or failed: the POST landed but its answer was lost or refused) means the
 * create reached the server: it is settled here (settleCreate), the same as a 409
 * resolution, so a failed create never lingers until a manual retry and the flush
 * doesn't re-POST it. This is generic: every per-user entity goes through here.
 * Returns true when it enqueued ops (the caller emits onEnqueued after commit).
 */
/**
 * A row stored before the server had an attribute answers `null` for it (Strapi fills defaults
 * only on new writes), e.g. a meal's `estimateExact` or a saved meal's `useCount`. A local column
 * that is NOT NULL with a default can't hold that: the null is dropped, so an insert takes the
 * default and an update keeps the local value.
 */
function withoutNullDefaults(table: (typeof ENTITY_TABLES)[EntityName], fields: Record<string, unknown>): Record<string, unknown> {
  const cols = getTableColumns(table) as Record<string, { notNull: boolean; hasDefault: boolean }>;
  for (const [key, value] of Object.entries(fields)) {
    if (value === null && cols[key]?.notNull && cols[key]?.hasDefault) delete fields[key];
  }
  return fields;
}

function applyServerRow(db: Db, entity: EntityName, srv: ServerEntity): boolean {
  const table = ENTITY_TABLES[entity];
  const fields = withoutNullDefaults(table, serverData(entity, pickColumns(table, srv)));
  fields.deletedAt = srv.deletedAt ?? null;

  const local =
    db.select().from(table).where(eq(table.documentId, srv.documentId)).get() ??
    db.select().from(table).where(eq(table.clientId, srv.clientId ?? srv.documentId)).get();
  const clientId = local?.clientId ?? srv.clientId ?? srv.documentId;
  // The local row's create has just landed (its first documentId), and it's live on both
  // sides: rows that went out without a ref to it get it now (refs.ts backfillRefs).
  const landed = !!local && !local.documentId && !local.deletedAt && !srv.deletedAt;
  const backfill = () => landed && backfillRefs(db, entity as PushEntity, local.clientId, srv.documentId) > 0;

  // An update left over by the settle is new work for the flush: report it so the caller
  // emits onEnqueued (otherwise it would wait for the next timed sync).
  let settled = false;
  if (local && !srv.deletedAt && srv.clientId === local.clientId) {
    const create = db
      .select()
      .from(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, local.clientId), eq(outbox.op, 'create')))
      .get();
    settled = create ? settleCreate(db, entity as PushEntity, create, srv) : false;
  }

  if (local && hasPendingOps(db, entity, local.clientId)) {
    if (!local.documentId) {
      db.update(table)
        .set({ documentId: srv.documentId } as never)
        .where(eq(table.clientId, local.clientId))
        .run();
    }
    return backfill() || settled;
  }

  const clash = resolveNaturalKeyClash(db, entity, srv, clientId);

  if (clash.kind === 'rivalKept') {
    // The pulled row loses: store it already tombstoned (the live natural-key index allows
    // that) and queue its delete, so the server converges on the rival on every device.
    const stamp = nowIso();
    const tomb = { ...fields, deletedAt: stamp };
    if (!local) db.insert(table).values({ ...tomb, clientId } as never).run();
    else db.update(table).set(tomb as never).where(eq(table.clientId, clientId)).run();
    db.insert(outbox)
      .values({ entity, clientId, op: 'delete', payload: { deletedAt: stamp }, createdAt: stamp } as never)
      .run();
    if (clash.carry && Object.keys(clash.carry).length > 0) {
      enqueueInTx(db, { entity: entity as PushEntity, clientId: clash.rivalClientId, op: 'update', payload: clash.carry });
    }
    return true;
  }

  if (!local) {
    db.insert(table)
      .values({ ...fields, clientId } as never)
      .run();
  } else {
    db.update(table)
      .set(fields as never)
      .where(eq(table.clientId, clientId))
      .run();
  }

  if (clash.kind === 'serverKept' && clash.carry) {
    enqueueInTx(db, { entity: entity as PushEntity, clientId, op: 'update', payload: clash.carry });
  }
  const backfilled = backfill();
  return settled || clash.kind !== 'none' || backfilled;
}

/**
 * Keys of `current` that differ from `base`.
 * strict: a key absent from `base` counts as changed (in-flight update snapshots,
 * where "absent" means "not sent", not "null"). Non-strict treats absent as null
 * (create snapshots and 409 server-row comparisons).
 */
function diffKeys(
  current: Record<string, unknown>,
  base: Record<string, unknown>,
  { ignoreNullFor = [], strict = false }: { ignoreNullFor?: readonly string[]; strict?: boolean } = {},
) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(current)) {
    if (v == null && ignoreNullFor.includes(k)) continue;
    if (strict && !(k in base)) out[k] = v;
    else if (canonicalJson(v ?? null) !== canonicalJson(base[k] ?? null)) out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// flush

/** retry: not acked, but run the op again in this flush (it was re-keyed). */
type Outcome = 'acked' | 'requeued' | 'retry' | 'wait' | 'skip' | { stop: ApiErrorKind };

const flights = new Map<Db, { epoch: number; promise: Promise<FlushResult> }>();

/** Drops in-memory runtime state (single-flight bookkeeping). Tests use it to simulate a restart. */
export function resetSyncRuntime(): void {
  recordPass(undefined);
  flights.clear();
  syncFlights.clear();
  pullErrors.clear();
}

/**
 * Sends pending ops oldest first (autoincrement id), each in its own
 * transaction. Concurrent calls share one run.
 *
 * Errors:
 *  - offline: stop; op kept, attempts/backoff untouched (not the op's fault; the
 *    reconnect trigger retries at once)
 *  - server (5xx): stop; op kept with attempts+1 and backoff
 *  - 404 on PUT (the row is gone or not the caller's): the op moves to 'failed'; continue
 *  - any server answer (404/405/5xx…) for an AHEAD_OF_SERVER type: op kept pending with
 *    backoff and skipped; the flush continues (it can never block the other ops)
 *  - unauthorized (401): stop; ops kept, attempts untouched, session.expired = true
 *  - forbidden (403): stop; ops kept, attempts untouched, opts.onForbidden()
 *  - invalid (400) / unexpected conflict on PUT: the op moves to 'failed' (lastError,
 *    issues, failedAt); it isn't retried until retryFailedOp or a new local edit, and the
 *    flush continues with the next op (the queue is never blocked)
 *  - invalid without a status (no request was made: e.g. the server URL is missing or
 *    not allowed): stop; op kept as is (not the op's fault)
 *  - POST 409 whose clientId belongs to another account: re-key once, then 'failed'
 * A failed create whose row turns out to be on the server after all (a pull brings it,
 * or a 409 resolves it) is settled by settleCreate: what's left of its payload becomes
 * an update re-armed as 'pending'. The create's failure was about the POST, which the
 * server has since taken, so the leftover edits deserve a fresh try instead of waiting
 * for a manual retry; if they are refused again, the update fails on its own.
 * Later ops for a clientId whose earlier op was skipped or failed wait too (order per row).
 * An op whose ref (refs.ts: a session's gymId) names a row whose create is still queued
 * waits too: skipped for this pass with no attempt counted, keeping its place.
 * Non-ApiErrors (bugs, a simulated crash) propagate; the op stays in place.
 */
export function flush(db: Db, api: Api, opts: SyncOptions = {}): Promise<FlushResult> {
  return flushIn(db, api, opts, startRun());
}

function flushIn(db: Db, api: Api, opts: SyncOptions, run: Run): Promise<FlushResult> {
  const existing = flights.get(db);
  // Never join a run from an older epoch: it is aborting.
  if (existing && existing.epoch === run.epoch) return existing.promise;
  const promise = track(
    runFlush(db, api, opts, run).finally(() => {
      if (flights.get(db)?.promise === promise) flights.delete(db);
    }),
  );
  flights.set(db, { epoch: run.epoch, promise });
  return promise;
}

async function runFlush(db: Db, api: Api, opts: SyncOptions, run: Run): Promise<FlushResult> {
  const remaining = () => db.select({ id: outbox.id }).from(outbox).all().length;
  // Photos whose meal is no longer queued (sent and answered 409, discarded, wiped) are deleted
  sweepQueuedPhotos(new Set(db.select({ clientId: outbox.clientId }).from(outbox).where(and(eq(outbox.entity, 'meal_entries'), eq(outbox.op, 'create'))).all().map((r) => r.clientId)));
  let sent = 0;
  try {
    checkpoint(run);
    return await flushOps(db, api, opts, run, (n) => (sent = n));
  } catch (e) {
    if (!(e instanceof SyncAborted)) throw e;
    return { sent, remaining: remaining(), stoppedBy: e.reason };
  }
}

async function flushOps(
  db: Db,
  api: Api,
  opts: SyncOptions,
  run: Run,
  progress: (sent: number) => void,
): Promise<FlushResult> {
  const remaining = () => db.select({ id: outbox.id }).from(outbox).all().length;

  const processed = new Set<number>();
  let sent = 0;
  let stoppedBy: ApiErrorKind | undefined;

  for (let step = 0; ; step++) {
    const blocked = new Set<string>();
    const t = now();
    let next: OpRow | undefined;
    for (const o of listOps(db)) {
      const key = opKey(o);
      if (blocked.has(key)) continue;
      // Failed, done, backing off, or an entity the server doesn't announce (kept pending as is)
      if (o.status === 'failed' || processed.has(o.id) || (o.nextAttemptAt && Date.parse(o.nextAttemptAt) > t) || entityOff(o.entity as EntityName)) {
        blocked.add(key);
        continue;
      }
      next = o;
      break;
    }
    if (!next) break;
    // Iteration guard: stop gracefully; syncAll re-arms a run while it makes progress.
    if (step >= loopLimits.flush) return { sent, remaining: remaining(), stoppedBy: 'limit' };

    checkpoint(run);
    processed.add(next.id);
    const outcome = await sendOp(db, api, next, opts, run);
    bumpOutbox();
    if (outcome === 'acked' || outcome === 'requeued') progress(++sent);
    // The op changed while in flight (or a 409 left edits to send, or it was re-keyed): run it again.
    if (outcome === 'requeued' || outcome === 'retry') processed.delete(next.id);
    if (typeof outcome === 'object') {
      stoppedBy = outcome.stop;
      break;
    }
  }
  return stoppedBy ? { sent, remaining: remaining(), stoppedBy } : { sent, remaining: remaining() };
}

function localDocumentId(db: Db, entity: PushEntity, clientId: string): string | null {
  const table = ENTITY_TABLES[entity];
  return db.select({ d: table.documentId }).from(table).where(eq(table.clientId, clientId)).get()?.d ?? null;
}

async function sendOp(db: Db, api: Api, queued: OpRow, opts: SyncOptions, run: Run): Promise<Outcome> {
  const entity = queued.entity as PushEntity;
  const base = `/api/${ENTITY_PATHS[entity]}`;
  // Refs to other rows (refs.ts): a ref whose target's create is still queued waits
  // (no attempt counted, the op keeps its place); a resolved ref is stored on the op
  // before anything is sent, so a re-send, a 409 diff and the in-flight check all see it.
  // A ref sent as null because its target's create failed is kept on the local row in
  // the same transaction (refs.ts keepRefs), so a crash can't lose it.
  const resolved = resolveRefs(db, entity, queued.payload);
  if (resolved.kind === 'wait') return 'wait';
  let o = queued;
  if (resolved.payload !== queued.payload) {
    db.transaction((tx) => {
      tx.update(outbox).set({ payload: resolved.payload }).where(eq(outbox.id, queued.id)).run();
      if (resolved.kept) keepRefs(tx as unknown as Db, entity, queued.clientId, resolved.kept);
    });
    o = { ...queued, payload: resolved.payload };
  }
  const sentSnapshot = { op: o.op, payload: json(o.payload) };

  try {
    if (o.op === 'create') {
      // Committed before the request: from here on the server may have the row.
      if (!o.sentAt) db.update(outbox).set({ sentAt: nowIso() }).where(eq(outbox.id, o.id)).run();
      let res: One;
      const photoFile = entity === 'meal_entries' && typeof o.payload[PHOTO_FILE] === 'string' ? (o.payload[PHOTO_FILE] as string) : null;
      // A missing photo (deleted meanwhile) sends the meal as typed: estimated from its description
      // Read by the op's own clientId: the path in the payload is only a marker (security on #312)
      const photo = photoFile ? readQueuedPhoto(o.clientId) : null;
      try {
        res = photo
          ? await call<One>(run, api, '/api/meal-entries/photo', { method: 'POST', body: photoCreateBody(o, photo), timeoutMs: PHOTO_TIMEOUT_MS } as RequestInit)
          : await call<One>(run, api, `${base}?${encode(fieldParams(entity))}`, {
              method: 'POST',
              body: json({ data: pushData(entity, o.payload) }),
            });
      } catch (e) {
        if (!(e instanceof ApiError) || e.kind !== 'conflict') throw e;
        const taken = alreadyExists(entity, e);
        // A Nokaru workout created with a merged record (timed and merged offline): it's never
        // adopted away for an import row holding that record, the import row goes (activity.md §3)
        if (taken?.field === 'hcRecordId' && entity === 'activity_sessions' && o.payload.source === 'nokaru' && typeof o.payload.hcRecordId === 'string') {
          return await resolveActivityMerge(db, api, o, base, run, taken.documentId);
        }
        if (taken) return await adoptExisting(db, api, o, base, run, taken);
        return await resolveConflict(db, api, o, base, run);
      }
      // Sent: the photo is on the server now (or there was none to send)
      if (photoFile) deleteQueuedPhoto(o.clientId);
      return finishCreate(db, o.id, entity, res.data, sentSnapshot);
    }

    const documentId = localDocumentId(db, entity, o.clientId);
    if (!documentId) return 'wait'; // its create hasn't been acked yet
    const data = o.op === 'delete' ? { deletedAt: o.payload.deletedAt } : withoutImmutable(o.payload);
    let res: One;
    try {
      res = await call<One>(run, api, `${base}/${encodeURIComponent(documentId)}?${encode(fieldParams(entity))}`, {
        method: 'PUT',
        body: json({ data: pushData(entity, data) }),
      });
    } catch (e) {
      // Edit sets on sets that changed since (gym.md workout-sessions `setsRev`): keep the user's
      // edit for the review to offer, and take the newer sets
      if (entity === 'workout_sessions' && o.op === 'update' && e instanceof ApiError && e.status === 409 && e.code === 'stale_sets') {
        return await resolveStaleSets(db, api, o, base, run);
      }
      const taken = entity === 'activity_sessions' && o.op === 'update' && e instanceof ApiError && e.kind === 'conflict' ? alreadyExists(entity, e) : null;
      if (taken?.field === 'hcRecordId' && typeof o.payload.hcRecordId === 'string') return await resolveActivityMerge(db, api, o, base, run, taken.documentId);
      throw e;
    }
    return finishPut(db, o.id, entity, res.data, sentSnapshot);
  } catch (e) {
    return failOp(db, o, e, opts);
  }
}

/**
 * 409 `stale_sets` on a session's PUT (gym.md workout-sessions): the sets changed on the server
 * after Edit sets opened (Claude's past-set tools, an undo, another phone). Nothing was written.
 * The user's sets are kept for the review (staleEdits.ts: Review or Keep mine), the op loses
 * `sets` and `ifSetsRev` (anything else it carries, a note or an effort, still goes), and the
 * phone takes the server's sets and revision. Never sent again as they were: that would be the
 * silent overwrite the precondition is there to stop.
 */
async function resolveStaleSets(db: Db, api: Api, o: OpRow, base: string, run: Run): Promise<Outcome> {
  // The row as the server has it now, read as resolveConflict reads one (by clientId, one row)
  const q = encode([
    ['filters[clientId][$eq]', o.clientId],
    ['pagination[start]', '0'],
    ['pagination[limit]', '1'],
    ['pagination[withCount]', 'false'],
    ...fieldParams('workout_sessions'),
  ]);
  const srv = (await call<Many>(run, api, `${base}?${q}`)).data[0] ?? null;
  const cur = db.select().from(outbox).where(eq(outbox.id, o.id)).get();
  const mine = (cur ?? o).payload?.sets;
  if (Array.isArray(mine)) keepStaleEdit(o.clientId, { sets: mine as WorkoutSet[], at: nowIso() });
  const outcome = db.transaction((tx) => {
    const now = tx.select().from(outbox).where(eq(outbox.id, o.id)).get();
    let out: Outcome = 'acked';
    if (now) {
      const { sets: _s, ifSetsRev: _r, ...rest } = now.payload ?? {};
      if (Object.keys(rest).length === 0) tx.delete(outbox).where(eq(outbox.id, o.id)).run();
      else {
        tx.update(outbox).set({ payload: rest }).where(eq(outbox.id, o.id)).run();
        out = 'requeued';
      }
    }
    // Only the sets and their revision: what's left of the op is still to send
    if (srv && Array.isArray(srv.sets)) {
      tx.update(workoutSessions)
        .set({ sets: srv.sets as WorkoutSet[], setsRev: typeof srv.setsRev === 'number' ? srv.setsRev : null })
        .where(eq(workoutSessions.clientId, o.clientId))
        .run();
    }
    return out;
  });
  return outcome;
}

/**
 * Server #84: a POST of a second live row for an owner's natural key (a day-off's localDate,
 * a weight entry's non-null externalId, a check-in's weekOf) is 409 with
 * `details: { code: 'already_exists', field, documentId, clientId }`. Only for an entity
 * with a NATURAL_KEY; any other 409 keeps the clientId path (resolveConflict).
 */
function alreadyExists(entity: PushEntity, e: ApiError): { documentId: string; field: unknown } | null {
  if (!NATURAL_KEY[entity]) return null;
  const d = (e.body as { error?: { details?: Record<string, unknown> } } | undefined)?.error?.details;
  return d?.code === 'already_exists' && typeof d.documentId === 'string' ? { documentId: d.documentId, field: d.field } : null;
}

/**
 * Merge ops already retried once after tombstoning an import row, per flush pass (a second 409 in
 * the same pass drops the merge). The retry runs in the same pass, so nothing outlives it.
 */
const mergeRetried = new WeakMap<Run, Set<number>>();
const retriedIn = (run: Run) => {
  let set = mergeRetried.get(run);
  if (!set) mergeRetried.set(run, (set = new Set()));
  return set;
};

/**
 * A merge PUT (an activity session taking a Health Connect record), or the POST of a Nokaru
 * workout created with one, got 409 `already_exists`: the
 * server already has a live row holding that record, which this phone hasn't pulled yet
 * (docs/contracts/activity.md §3):
 *  - an import row: tombstone it on the server, then send the merge again, once;
 *  - a Nokaru workout (another phone merged the record into it), or a second 409: drop this
 *    merge (hcRecordId and hcOrigin); the workout keeps its own numbers, sent without them.
 */
async function resolveActivityMerge(db: Db, api: Api, o: OpRow, base: string, run: Run, documentId: string): Promise<Outcome> {
  const recordId = o.payload.hcRecordId as string;
  const retried = retriedIn(run);
  if (!retried.has(o.id)) {
    const q = encode([
      ['filters[documentId][$eq]', documentId],
      ['pagination[start]', '0'],
      ['pagination[limit]', '1'],
      ['pagination[withCount]', 'false'],
      ...fieldParams('activity_sessions'),
    ]);
    const found = (await call<Many>(run, api, `${base}?${q}`)).data[0];
    if (!found || found.deletedAt) return 'retry'; // gone meanwhile: the merge can go now
    if (found.source === 'health_connect') {
      retried.add(o.id);
      const gone = await call<One>(run, api, `${base}/${encodeURIComponent(documentId)}?${encode(fieldParams('activity_sessions'))}`, {
        method: 'PUT',
        body: json({ data: { deletedAt: nowIso() } }),
      });
      db.transaction((tx) => {
        applyServerRow(tx as unknown as Db, 'activity_sessions', gone.data);
      });
      return 'retry';
    }
  }
  retried.delete(o.id);
  db.transaction((tx) => dropActivityMerge(tx as unknown as Db, o.clientId, recordId));
  return 'retry';
}

/**
 * The server refused our create because it already holds a live row for this natural key:
 * adopt that row instead of failing the op. Our create never reached the server, so its
 * sentAt is cleared and the server row is applied like a pull: the clash code drops our
 * never-sent row and its ops and carries our content into the server row (the same
 * natural-key merge as a pull, e.g. a day-off note filling an empty one). Nothing is
 * marked failed. If the row is gone again by the time we look (deleted meanwhile), the op
 * backs off and the next POST succeeds.
 */
async function adoptExisting(db: Db, api: Api, o: OpRow, base: string, run: Run, taken: { documentId: string }): Promise<Outcome> {
  const entity = o.entity as PushEntity;
  const q = encode([
    ['filters[documentId][$eq]', taken.documentId],
    ['pagination[start]', '0'],
    ['pagination[limit]', '1'],
    ['pagination[withCount]', 'false'],
    ...fieldParams(entity),
  ]);
  const res = await call<Many>(run, api, `${base}?${q}`);
  const srv = res.data[0];
  if (!srv || srv.deletedAt) throw new ApiError('server', { status: 409, message: 'already_exists row is gone; retrying' });
  db.transaction((tx) => {
    tx.update(outbox)
      .set({ sentAt: null })
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, o.clientId)))
      .run();
    applyServerRow(tx as unknown as Db, entity, srv);
  });
  return 'acked';
}

/**
 * A row the server just answered outside the outbox (a photo meal saved by
 * `POST /api/meal-entries/photo`, camera contract) stored as a pull would store it, so it shows
 * at once instead of on the next pull. Ops it leaves for the flush are announced.
 */
export function storeServerRow(db: Db, entity: EntityName, srv: Record<string, unknown> & { documentId: string; updatedAt: string; clientId?: string }): void {
  let enqueued = false;
  db.transaction((tx) => {
    enqueued = applyServerRow(tx as unknown as Db, entity, srv);
  });
  if (enqueued) emitEnqueued();
}

/**
 * POST got 409: the clientId exists on the server. If the GET by clientId finds it,
 * it's ours (an earlier send landed): treat as success. If it finds nothing, the
 * clientId belongs to another account (clientId is globally unique, server #4):
 * re-key the row and its ops to a fresh uuid and retry, once.
 */
async function resolveConflict(db: Db, api: Api, o: OpRow, base: string, run: Run): Promise<Outcome> {
  const entity = o.entity as PushEntity;
  // limit=1 + withCount=false: one row, and no COUNT query on the server (§3.6).
  const q = encode([
    ['filters[clientId][$eq]', o.clientId],
    ['pagination[start]', '0'],
    ['pagination[limit]', '1'],
    ['pagination[withCount]', 'false'],
    ...fieldParams(entity),
  ]);
  const res = await call<Many>(run, api, `${base}?${q}`);
  const srv = res.data[0];
  if (!srv) {
    if (o.rekeys >= 1) {
      throw new ApiError('conflict', { status: 409, message: 'clientId collides with another account after a re-key' });
    }
    rekey(db, entity, o.clientId, newClientId());
    return 'retry';
  }

  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, o.id)).get();
    let outcome: Outcome = 'acked';
    if (cur) {
      // Whatever the server has, it isn't necessarily our latest payload: send the difference.
      if (cur.op !== 'create') outcome = 'requeued';
      else if (settleCreate(tx as unknown as Db, entity, cur, srv)) outcome = 'requeued';
    }
    applyServerRow(tx as unknown as Db, entity, srv);
    return outcome;
  });
}

/**
 * Moves a local row and all its outbox ops to a new clientId (the PK) in one
 * transaction. The create's sentAt is cleared (the new id was never on the wire) and
 * its re-key count bumped.
 * NOTE: a screen holding the old clientId will no longer find the row.
 */
function rekey(db: Db, entity: PushEntity, from: string, to: string): void {
  const table = ENTITY_TABLES[entity];
  db.transaction((tx) => {
    tx.update(table)
      .set({ clientId: to } as never)
      .where(eq(table.clientId, from))
      .run();
    const ops = tx
      .select()
      .from(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, from)))
      .all();
    for (const op of ops) {
      const isCreate = op.op === 'create';
      tx.update(outbox)
        .set({
          clientId: to,
          ...(isCreate
            ? { payload: { ...op.payload, clientId: to }, sentAt: null, rekeys: op.rekeys + 1 }
            : {}),
        })
        .where(eq(outbox.id, op.id))
        .run();
    }
    // Sessions that name this row by its clientId follow it to the new one.
    rekeyRefs(tx as unknown as Db, entity, from, to);
    // Durable {from → to} for the device-only state outside SQLite (rekeyMap.ts).
    recordRekey(tx as unknown as Db, entity, from, to);
  });
  // Device-only state that names the row (the open gym-day draft, the trip, the pick)
  // follows next, in the same flow, before the retry runs. The entry recorded above keeps
  // this durable: a kill before it completes is caught up at the next start (rekeyMap.ts).
  applyPendingRekeys(db, entity);
}

function finishCreate(
  db: Db,
  opId: number,
  entity: PushEntity,
  srv: ServerEntity,
  sent: { op: string; payload: string },
): Outcome {
  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, opId)).get();
    let outcome: Outcome = 'acked';
    if (cur && cur.op === sent.op && json(cur.payload) === sent.payload) {
      tx.delete(outbox).where(eq(outbox.id, opId)).run();
    } else if (cur) {
      // Updated while in flight: what's left to send is the change since the POST.
      const rest = withoutImmutable(diffKeys(cur.payload, JSON.parse(sent.payload) as Record<string, unknown>));
      if (Object.keys(rest).length === 0) tx.delete(outbox).where(eq(outbox.id, opId)).run();
      else {
        tx.update(outbox).set({ op: 'update', payload: rest }).where(eq(outbox.id, opId)).run();
        outcome = 'requeued';
      }
    }
    applyServerRow(tx as unknown as Db, entity, srv);
    return outcome;
  });
}

function finishPut(
  db: Db,
  opId: number,
  entity: PushEntity,
  srv: ServerEntity,
  sent: { op: string; payload: string },
): Outcome {
  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, opId)).get();
    let outcome: Outcome = 'acked';
    if (cur && cur.op === sent.op && json(cur.payload) === sent.payload) {
      tx.delete(outbox).where(eq(outbox.id, opId)).run();
    } else if (cur && cur.op === 'update' && sent.op === 'update') {
      const rest = diffKeys(cur.payload, JSON.parse(sent.payload) as Record<string, unknown>, { strict: true });
      if (Object.keys(rest).length === 0) tx.delete(outbox).where(eq(outbox.id, opId)).run();
      else {
        // Edits made on top of this save while it was in flight: their sets were built on ours, so
        // their precondition is the revision this save just made (gym.md workout-sessions `setsRev`)
        const sentBase = (JSON.parse(sent.payload) as Record<string, unknown>).ifSetsRev;
        const rebased = entity === 'workout_sessions' && sentBase !== undefined && 'sets' in rest && typeof srv.setsRev === 'number' ? { ...rest, ifSetsRev: srv.setsRev } : rest;
        tx.update(outbox).set({ payload: rebased }).where(eq(outbox.id, opId)).run();
        outcome = 'requeued';
      }
    } else if (cur) {
      outcome = 'requeued'; // became a delete while in flight
    }
    applyServerRow(tx as unknown as Db, entity, srv);
    return outcome;
  });
}

/** Does the error's message, issues or body mention `word`? */
function mentions(e: ApiError, word: string): boolean {
  return json({ message: e.message, issues: e.issues ?? null, body: e.body ?? null }).includes(word);
}

/**
 * Dev aid: a 400 that mentions gymId usually means the server and the app disagree
 * (a server without gyms, or an older one). One clear line, no payload, no ids.
 */
function warnGymIdMismatch(e: unknown, what: string): void {
  if (!__DEV__ || !(e instanceof ApiError) || e.status !== 400 || !mentions(e, 'gymId')) return;
  console.warn(
    `sync: the server refused ${what} over gymId (400). The server may not match this app: sessions with a gym need the server with gyms.`,
  );
}

/**
 * Server #65 (server/src/middlewares/session-gym.ts): a session push whose gymId names
 * no gym the caller owns is a 400 ValidationError with `error.details.code`
 * 'gym_not_found'. That contract field is the only thing matched.
 */
function isGymNotFound(e: ApiError): boolean {
  const code = (e.body as { error?: { details?: { code?: unknown } } } | undefined)?.error?.details?.code;
  return e.status === 400 && code === 'gym_not_found';
}

/**
 * On gym_not_found the workout must never be dropped: the op runs again at once, with
 * no attempt counted. The outbox row is re-read in a transaction, since it may have
 * changed while the request was in flight:
 *  - still the same op with the gymId that was refused: its current payload (with any
 *    edit merged meanwhile) gets gymId null;
 *  - anything else (an update that became a delete, a new gymId, gone): it is left as
 *    it is and simply runs again.
 * Only once per refused gymId: the resent op has gymId null, so a second gym_not_found
 * fails it the usual way. The local gymClientId is left as it is; backfill only runs
 * when a gym's own create lands, never for a gym the server refused.
 */
function retryWithoutGym(db: Db, o: OpRow, e: ApiError): boolean {
  if (o.entity !== 'workout_sessions' || o.op === 'delete' || !isGymNotFound(e)) return false;
  const refused = o.payload?.gymId;
  if (refused == null) return false;
  db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, o.id)).get();
    if (!cur || cur.op !== o.op || cur.payload?.gymId !== refused) return;
    tx.update(outbox)
      .set({ payload: { ...cur.payload, gymId: null } })
      .where(eq(outbox.id, o.id))
      .run();
  });
  return true;
}

function failOp(db: Db, o: OpRow, e: unknown, opts: SyncOptions): Outcome {
  if (!(e instanceof ApiError)) throw e;
  if (retryWithoutGym(db, o, e)) return 'retry';
  warnGymIdMismatch(e, `a ${o.entity} ${o.op}`);
  const bump = (lastError: string) => {
    const attempts = o.attempts + 1;
    db.update(outbox)
      .set({ attempts, lastError, nextAttemptAt: new Date(now() + backoffMs(attempts)).toISOString() })
      .where(eq(outbox.id, o.id))
      .run();
  };
  const describe = () => json({ kind: e.kind, status: e.status ?? null, message: e.message, issues: e.issues ?? null });
  const fail = () => {
    db.update(outbox)
      .set({
        status: 'failed',
        failedAt: nowIso(),
        attempts: o.attempts + 1,
        lastError: describe(),
        issues: e.issues ?? null,
        nextAttemptAt: null,
      })
      .where(eq(outbox.id, o.id))
      .run();
  };

  switch (e.kind) {
    case 'offline':
      db.update(outbox).set({ lastError: describe() }).where(eq(outbox.id, o.id)).run();
      return { stop: 'offline' };
    case 'server':
      // A type ahead of the server never blocks the queue: whatever the server says about it
      // (404/405/501: not built yet; 5xx or anything else), the op stays pending with backoff,
      // is skipped for this pass, and the other ops carry on.
      if (AHEAD_OF_SERVER.has(o.entity as EntityName)) {
        bump(describe());
        return 'skip';
      }
      // 404: the row doesn't exist or isn't ours (contract). Retrying can't help, and
      // stopping would block the whole queue behind it: fail this op, carry on.
      if (e.status === 404) {
        fail();
        return 'skip';
      }
      bump(describe());
      return { stop: e.kind };
    case 'unauthorized':
      useSession.getState().setExpired(true);
      return { stop: 'unauthorized' };
    case 'forbidden':
      opts.onForbidden?.();
      return { stop: 'forbidden' };
    case 'invalid':
      // No status: no request was made (server URL missing / not allowed). Not the op's fault.
      if (e.status === undefined) {
        db.update(outbox).set({ lastError: describe() }).where(eq(outbox.id, o.id)).run();
        return { stop: 'invalid' };
      }
      fail();
      return 'skip';
    case 'conflict':
      fail();
      return 'skip';
  }
}

// ---------------------------------------------------------------------------
// pull

/**
 * Query string for one keyset pull page (roadmap §3.4/§3.6): compound cursor
 * filter (none before the first row is received), stable sort, start=0 /
 * limit=200 / withCount=false (no page, pageSize or counts), explicit fields.
 */
export function pullQuery(entity: EntityName, cursor: { updatedAt: string; documentId: string } | null): string {
  const params: Params = [];
  if (cursor) {
    params.push(
      ['filters[$or][0][updatedAt][$gt]', cursor.updatedAt],
      ['filters[$or][1][$and][0][updatedAt][$eq]', cursor.updatedAt],
      ['filters[$or][1][$and][1][documentId][$gt]', cursor.documentId],
    );
  }
  params.push(
    ['sort[0]', 'updatedAt:asc'],
    ['sort[1]', 'documentId:asc'],
    ['pagination[start]', '0'],
    ['pagination[limit]', String(PULL_PAGE_SIZE)],
    ['pagination[withCount]', 'false'],
    ...fieldParams(entity),
  );
  return encode(params);
}

function readCursor(db: Db, entity: EntityName) {
  const s = db.select().from(syncState).where(eq(syncState.entity, entity)).get();
  return s?.cursorUpdatedAt && s.cursorDocumentId
    ? { updatedAt: s.cursorUpdatedAt, documentId: s.cursorDocumentId }
    : null;
}

function reportError(e: unknown, opts: SyncOptions): void {
  if (!(e instanceof ApiError)) return;
  if (e.kind === 'unauthorized') useSession.getState().setExpired(true);
  if (e.kind === 'forbidden') opts.onForbidden?.();
}

const pulledListeners = new Set<(entity: EntityName) => void>();

/**
 * Fires after a pulled page with rows has committed (screens that don't use a live
 * query, e.g. the Move summary, refresh on it). Returns unsubscribe.
 */
export function onPulled(listener: (entity: EntityName) => void): () => void {
  pulledListeners.add(listener);
  return () => void pulledListeners.delete(listener);
}

function emitPulled(entity: EntityName): void {
  for (const l of [...pulledListeners]) {
    try {
      l(entity);
    } catch {
      // a faulty listener must not fail the pull
    }
  }
}

/**
 * A feature's step after the first complete pull of an entity on this device. It runs in
 * the transaction of the page that records `pulledAt`, after that page's rows are applied,
 * and returns true when it enqueued an op (so the flush is woken). Features register
 * themselves (e.g. features/gyms/syncHooks.ts); core sync imports no feature code.
 */
export type FirstPullHook = (tx: Db) => boolean;
const firstPullHooks = new Map<EntityName, Set<FirstPullHook>>();

/** Registers a first-pull step for `entity` (once per function). Returns unregister. */
export function onFirstPull(entity: EntityName, hook: FirstPullHook): () => void {
  let set = firstPullHooks.get(entity);
  if (!set) firstPullHooks.set(entity, (set = new Set()));
  set.add(hook);
  return () => {
    set.delete(hook);
  };
}

/**
 * Keyset pagination: every request is start=0 of the cursor-filtered remainder.
 * Each page's upserts and the cursor advance (to its last row) commit in one
 * transaction. Stops on a page with fewer than 200 rows, and that page also records
 * `pulledAt` (hasPulled, syncMarks.ts).
 * Throws on failure (after setting session.expired on 401 / calling onForbidden on 403).
 */
export function pull(db: Db, api: Api, entity: EntityName, opts: SyncOptions = {}): Promise<void> {
  return track(
    pullIn(db, api, entity, opts, startRun()).catch((e: unknown) => {
      if (!(e instanceof SyncAborted)) throw e; // aborted / gated: nothing to report
    }),
  );
}

/** Throws SyncAborted when the run is cancelled or the gate closes. */
/** Where the `fields[]` an entity was last pulled with is kept (see resetCursorIfFieldsChanged). */
export const pulledFieldsKey = (entity: EntityName) => `sync.pulledFields.${entity}`;

/**
 * A newer app may store columns an older one didn't pull (a saved meal's `kind`, added with
 * leftovers): rows pulled before then keep those columns empty, and the keyset cursor is past
 * them, so they would never be read again (QA 2: a "(½)" leftover shown as a usual). When an
 * entity's `fields[]` differ from the ones it was last pulled with (or were never recorded), its
 * cursor is reset once, so the next pull reads every row again. `pulledAt` is kept.
 */
function resetCursorIfFieldsChanged(db: Db, entity: EntityName): void {
  const fields = requestFields(entity).join(',');
  let pulledWith: string | null = null;
  try {
    pulledWith = Storage.getItemSync(pulledFieldsKey(entity));
  } catch {
    // Unknown: treated as changed (one extra full pull at most)
  }
  if (pulledWith === fields) return;
  if (readCursor(db, entity)) {
    db.update(syncState).set({ cursorUpdatedAt: null, cursorDocumentId: null }).where(eq(syncState.entity, entity)).run();
  }
  try {
    Storage.setItemSync(pulledFieldsKey(entity), fields);
  } catch {
    // Not kept: the reset may happen again next time, which is only an extra full pull
  }
}

async function pullIn(db: Db, api: Api, entity: EntityName, opts: SyncOptions, run: Run): Promise<void> {
  checkpoint(run);
  resetCursorIfFieldsChanged(db, entity);
  const base = `/api/${ENTITY_PATHS[entity]}`;
  for (let pages = 0; ; pages++) {
    if (pages >= loopLimits.pull) throw new SyncLoopGuardError(`pull ${entity}`, loopLimits.pull);
    let page: Many;
    try {
      page = await call<Many>(run, api, `${base}?${pullQuery(entity, readCursor(db, entity))}`);
    } catch (e) {
      if (!(e instanceof SyncAborted)) {
        reportError(e, opts);
        warnGymIdMismatch(e, `a ${entity} pull`);
      }
      throw e;
    }
    const rows = page.data;
    const enqueued = db.transaction((tx) => {
      let any = false;
      // Read before this page records pulledAt: does this page complete the first pull?
      const hooks = firstPullHooks.get(entity);
      const firstPull = !!hooks?.size && rows.length < PULL_PAGE_SIZE && !hasPulled(tx as unknown as Db, entity);
      for (const row of rows) any = applyServerRow(tx as unknown as Db, entity, row) || any;
      if (firstPull) for (const hook of hooks!) any = hook(tx as unknown as Db) || any;
      const last = rows.at(-1);
      // The short last page (an empty one too) completes the pull: mark it (syncMarks.ts).
      const marks = {
        ...(last ? { cursorUpdatedAt: last.updatedAt, cursorDocumentId: last.documentId } : {}),
        ...(rows.length < PULL_PAGE_SIZE ? { pulledAt: nowIso() } : {}),
      };
      if (Object.keys(marks).length > 0) {
        tx.insert(syncState)
          .values({ entity, ...marks })
          .onConflictDoUpdate({ target: syncState.entity, set: marks })
          .run();
      }
      return any;
    });
    if (enqueued) emitEnqueued();
    if (rows.length > 0) emitPulled(entity);

    if (rows.length < PULL_PAGE_SIZE) return;
  }
}

// ---------------------------------------------------------------------------
// flush + pull everything

interface SyncFlight {
  epoch: number;
  promise: Promise<FlushResult>;
  /** Another trigger arrived while running: do one more pass before resolving. */
  dirty: boolean;
}
const syncFlights = new Map<Db, SyncFlight>();
const outboxSize = (db: Db) => db.select({ id: outbox.id }).from(outbox).all().length;
const MAX_SYNC_PASSES = 3;

/** Kinds that affect every entity: no point pulling the rest. */
const GLOBAL_STOP = new Set<string>(['offline', 'unauthorized', 'forbidden']);
const pullErrors = new Map<EntityName, string>();

/** The last pull failure per entity (cleared on that entity's next successful pull). */
export function getPullErrors(): ReadonlyMap<EntityName, string> {
  return pullErrors;
}

async function syncPass(db: Db, api: Api, opts: SyncOptions, run: Run): Promise<FlushResult> {
  if (beforeFlush) {
    try {
      checkpoint(run);
      await beforeFlush(db, guardedApi(run, api), opts);
    } catch (e) {
      if (e instanceof SyncAborted) return { sent: 0, remaining: outboxSize(db), stoppedBy: e.reason };
      console.warn('sync: the step before the flush failed', e);
    }
  }
  const result = await flushIn(db, api, opts, run);
  // 'limit' isn't an error: pull anyway (syncAll re-arms the rest of the flush).
  if (result.stoppedBy && result.stoppedBy !== 'limit') return result;
  for (const entity of PULL_ENTITIES) {
    // Not announced by this server: no request at all
    if (entityOff(entity)) {
      pullErrors.delete(entity);
      continue;
    }
    try {
      await pullIn(db, api, entity, opts, run);
      pullErrors.delete(entity);
    } catch (e) {
      if (e instanceof SyncAborted) return { ...result, stoppedBy: e.reason };
      // Not on the server yet (AHEAD_OF_SERVER): nothing to pull, nothing to report
      if (notOnServer(entity, e)) {
        pullErrors.delete(entity);
        continue;
      }
      // One entity failing (e.g. a bug or a local constraint) must not block the others.
      pullErrors.set(entity, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      console.warn(`sync: pull ${entity} failed`, e);
      // A global stop (offline, 401, 403) ends the pass and is reported, so the triggers'
      // backoff still runs and a failed pull is never recorded as a good pass.
      if (e instanceof ApiError && GLOBAL_STOP.has(e.kind)) return { ...result, stoppedBy: e.kind };
    }
  }
  return result;
}

/**
 * Flush, then pull every entity. Per-entity pull failures are recorded
 * (getPullErrors) and the remaining entities still pull; offline/401/403 stop
 * the pass. Concurrent calls share one run, but a call that arrives while it
 * runs marks it dirty, and it runs another full pass (up to 3) before resolving,
 * so an enqueue during the pull phase is flushed now, not at the next trigger.
 */
export function syncAll(db: Db, api: Api, opts: SyncOptions = {}): Promise<FlushResult> {
  const run = startRun();
  const existing = syncFlights.get(db);
  if (existing && existing.epoch === run.epoch) {
    existing.dirty = true;
    return existing.promise;
  }
  const flight: SyncFlight = { epoch: run.epoch, dirty: false, promise: Promise.resolve({ sent: 0, remaining: 0 }) };
  let rearm = false;
  flight.promise = (async () => {
    let result: FlushResult;
    let passes = 0;
    let progressed = false;
    let startedAs = 0;
    do {
      flight.dirty = false;
      const before = outboxSize(db);
      // Numbered as it starts: a write during this pass isn't counted as pushed by it.
      startedAs = beginPass();
      result = await syncPass(db, api, opts, run);
      progressed = result.remaining < before;
      passes++;
    } while (flight.dirty && !result.stoppedBy && passes < MAX_SYNC_PASSES);
    recordPass(result.stoppedBy, startedAs);
    // Pass cap hit while still dirty: don't strand that work until the 5-min interval.
    // Flush limit hit: one more run for the rest, but only while the outbox shrinks
    // (a run that makes no progress must not re-arm forever).
    rearm = (flight.dirty && !result.stoppedBy) || (result.stoppedBy === 'limit' && progressed);
    return result;
  })().finally(() => {
    if (syncFlights.get(db) === flight) syncFlights.delete(db);
    if (rearm) {
      setTimeout(() => {
        syncAll(db, api, opts).catch((e: unknown) => console.warn('sync: re-armed run failed', e));
      }, 0);
    }
  });
  track(flight.promise);
  syncFlights.set(db, flight);
  return flight.promise;
}
