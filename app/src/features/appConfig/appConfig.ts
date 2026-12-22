/**
 * GET /api/app-config (docs/contracts/notices.md): public, the same for everyone, cached 5
 * minutes. Today it carries `minVersionCode`: a build below it shows a calm "Update available"
 * prompt with a link to the latest GitHub Release. Never forced: the app keeps working offline.
 */
import * as Application from 'expo-application';
import Storage from 'expo-sqlite/kv-store';
import { z } from 'zod';
import { create } from 'zustand';

import { apiFetch } from '@/api/client';
import { now } from '@/data/clock';

/** Where "Get the update" goes: a constant, never a URL from the server. */
export const LATEST_RELEASE_URL = 'https://github.com/derrickmehaffy/nokaru/releases/latest';
/** "Not now" hides the prompt for a day; then it comes back. */
export const SNOOZE_MS = 24 * 60 * 60_000;

/** At most one read per this long (on start and resume). */
export const REFETCH_MS = 15 * 60_000;

export const APP_CONFIG_KEY = 'appConfig.cache';
export const UPDATE_SNOOZE_KEY = 'appConfig.updateSnoozedAt';

/**
 * Unknown keys are ignored (the contract may add some). `connectorUrl` is read loosely here (any
 * value) and checked by features/claudeAccess/connector.ts, so a bad one can never fail the whole
 * read and lose `minVersionCode`.
 */
const AppConfigSchema = z
  .object({ minVersionCode: z.number().int().nonnegative().nullable(), connectorUrl: z.unknown().optional() })
  .passthrough();

/**
 * The Claude connector's address from the server: a string, `null` (the connector is off), or
 * `undefined` (not sent: an older server, or never read). Only a string or null is kept.
 */
export type ConnectorUrlValue = string | null | undefined;

const connectorValueOf = (v: unknown): ConnectorUrlValue => (typeof v === 'string' || v === null ? v : undefined);

/**
 * Every feature flag app-config announces: **one per line, sorted**, so two PRs adding different
 * flags touch different lines and merge cleanly (PM, 2026-12-20; the server's tests did the same in
 * #1082). The parser, the cache, the defaults, the state and the tests all build from this list.
 * A flag is on only when the server says a literal `true`; absent (an older server) or anything else
 * is off, and a cached value counts only when it's literally `true`.
 *
 * Adding a flag: its line here (with its contract), and a `serverHasX` below if code reads it
 * outside React.
 */
export const FLAGS = [
  /** The server takes ad-hoc workouts (activity-session, docs/contracts/activity.md): only then the app offers them. */
  'activities',
  /** The server marks guessed item amounts (portion-questions.md: `amountQuestions`): only then the app asks "About how much?". */
  'amountQuestions',
  /** The server looks barcodes up (foods-barcode.md §5): only then the app offers Scan a barcode. */
  'barcodeLookup',
  /** The server keeps body measurements (body-measurements.md: `bodyMeasurements`): only then Progress › Body offers them and they sync. */
  'bodyMeasurements',
  /** Claude's break changes (mcp-plan-break.md §1: `breakWrites`, a literal true): only then the app asks for them. */
  'breakWrites',
  /** "Recent changes by Claude" lists usuals and My foods changes (mcp-food-tools.md §5: `claudeFoodChanges`, a literal true). */
  'claudeFoodChanges',
  /** The server builds data exports (export.md §4: `dataExport`, a literal true): only then Settings › Account shows "Export my data". */
  'dataExport',
  /** The server keeps day tags (day-tags.md: `dayTags`, a literal true): only then synced day tags sync. The Period tag is phone-only either way. */
  'dayTags',
  /** Workout sets keep `eased` and skips take `sore` (eased-sets.md §6: `easedSets`, a literal true): only then the app sends `eased`. */
  'easedSets',
  /** The server stores the profile's `eatingDisorderSafe` (profile.md): only then Settings offers it and the app sends it. */
  'eatingDisorderSafe',
  /** The export also streams from `GET /api/me/export` (#1039: `exportStream`, a literal true): only then the app downloads it natively. */
  'exportStream',
  /** The server stores the user's food profile (food-profile.md): only then Settings offers the food questions and the app calls /api/me/food-profile. */
  'foodProfile',
  /** Claude's Food preferences area (mcp-food-profile.md §1: `foodProfileConnector`, a literal true): only then the app asks for it. */
  'foodProfileConnector',
  /** Claude's Weight goal area (mcp-set-goal.md §1: `goalConnector`, a literal true): only then the app asks for it. */
  'goalConnector',
  /** The server stores a workout's `distanceSource` (activity.md §1a: `gpsDistance`): only then GPS distance is offered. */
  'gpsDistance',
  /** The server applies the gym heart-rate patch (activity.md §2: setHeartRates, cardioEnrichment). */
  'gymHrPatch',
  /** The server stores the gym `plates` field (gym.md, "Plates"): only then the app shows plate math. */
  'gymPlates',
  /** The server stores a session's `repeatOf`, `routineId` and `routineName` (gym-repeats.md §6: `gymRepeats`): only then the app sends and asks for them. */
  'gymRepeats',
  /** The server takes added lifts and kept lifts (gym.md "App switch": `liftLibrary`, a literal true): only then "Add a lift" shows and kept lifts sync. */
  /** The server takes imported lift history (gym.md "Imported sessions": `liftImport`, a literal true; #955): only then Import history shows. */
  'liftImport',
  'liftLibrary',
  /** The server takes live gym snapshots and voice commands (mcp-live-gym.md §4, §9: `liveCommands`): only then the gym day publishes and polls, and the app asks Changes by Claude for gym items (§8a). */
  'liveCommands',
  /** The server takes the live snapshot's per-lift `unit` (mcp-live-gym.md §2a: `liveLiftUnit`, a literal true). */
  'liveLiftUnit',
  /** The server sends `rate_set` to a phone that lists it (mcp-voice-control.md §13: `liveRateSet`, a literal true): only then the snapshot's `accepts` lists it. */
  'liveRateSet',
  /** The server takes the live snapshot's optional `variant` (mcp-live-gym.md §2: `liveVariant`, a literal true). */
  'liveVariant',
  /** Maintenance mode (maintenance.md §5: `maintenanceGoal`, a literal true): only then the app sends `goal` and uses the goal check-in. */
  'maintenanceGoal',
  /** The connector can write the user's own recipes (#650): only then Changes by Claude asks for recipe changes (?include=recipes; an older server answers 400). */
  'mcpRecipes',
  /** The server has the connector's `recipes` area (#627): only then Claude access shows the Recipes row and ever sends a `recipes` level (an older server refuses the key). */
  'mcpRecipesArea',
  /** The Claude connector logs water (mcp-write.md req. 22, server #578): only then Changes by Claude asks for water items (`include=water`). */
  'mcpWater',
  /**
   * The server takes "My foods" and label nutrients (my-foods.md §6). Until it says so, the app
   * hides My foods and never sends `food` or `nutrients` (an older server refuses unknown keys).
   */
  'myFoods',
  /** Package photos after a barcode miss (package-photos.md §1: `packagePhoto`, a literal true). */
  'packagePhoto',
  /** Claude's past-session set edits are in "Recent changes by Claude" and undoable (mcp-past-sets.md §4: `pastSetChanges`, a literal true). */
  'pastSetChanges',
  /** Planned breaks (pauses.md §1: `pauses`, a literal true): only then the type syncs and the app offers breaks. */
  'pauses',
  /** Plans carry per-week reps and lighter-week loads (plan-week-values.md §3: `planWeekReps`, a literal true): only then the gym day follows the week's reps. */
  'planWeekReps',
  /** The profile keeps synced preferences (preferences.md §7: `preferences`, a literal true): only then the app sends and reads them. */
  'preferences',
  /** The server stores the push-up ladder's rung (profile.md `pushupRung`): only then the app syncs it. */
  'pushupRung',
  /** The server reads order receipts (photo.md, mode=receipt): only then the photo screen offers Receipt. */
  'receiptPhoto',
  /** The server reads recipe photos (recipe-import.md §2, mode=recipe): only with `userRecipes`. */
  'recipeImportPhoto',
  /** The server imports recipes from a link (recipe-import.md §5, `POST /api/recipes/import`): only with `userRecipes`. */
  'recipeImportUrl',
  /** The server stores a session's `effort` (session-effort.md §3: `sessionEffort`): only then the app asks for it. */
  'sessionEffort',
  /** The server checks Edit sets' `ifSetsRev` and answers `setsRev` (gym.md workout-sessions: `setsPrecondition`, a literal true). */
  /** The server stores a set's effort and tag (gym.md "Set effort and tags": `setEffort`, a literal true; #950): only then the app offers them and sends them. */
  'setEffort',
  'setsPrecondition',
  /** The server stores a gym's `setupNotes` (gym.md "Setup notes": `setupNotes`, a literal true): only then the app shows and sends them. */
  'setupNotes',
  /** The server keeps sleep nights (sleep.md §5: `sleepNights`): only then Sleep from your watch is offered and sleep syncs. */
  'sleepNights',
  /** The server stores the user's steps-ramp ceiling (profile.md `stepRampCap`): only then Settings offers it and the app sends it. */
  'stepRampCap',
  /** Supersets (supersets.md, #956: `supersets`, a literal true): only then the app keeps and sends session groups and runs rounds. */
  'supersets',
  /** The server stores a profile's `targetsVersion` (targets-v2.md §6): only then the app sends it, offers the update and sets new users up on version 2. */
  'targetsVersion',
  /** The server has custom training plans and the session plan fields (training-plans.md §7: `trainingPlans`, a literal true): only then plans sync and Start follows the active plan. */
  'trainingPlans',
  /** The server has My recipes (user-recipes.md §7: `userRecipes`). */
  'userRecipes',
  /** The server takes the live snapshot's `accepts` and serves start requests (mcp-voice-control.md §9: `voiceControl`, a literal true). */
  'voiceControl',
  /** The server keeps saved warm-ups per lift (warmup-templates.md §3: `warmupTemplates`, a literal true): only then templates sync and apply. */
  'warmupTemplates',
] as const;
export type Flag = (typeof FLAGS)[number];
export type Flags = Record<Flag, boolean>;

/** Each flag from `src`: on only for a literal `true`. */
export const flagsOf = (src: Record<string, unknown>): Flags => Object.fromEntries(FLAGS.map((f) => [f, src[f] === true])) as Flags;

/** Every flag off: a first run, a failed cache read, and the tests' reset. */
export const NO_FLAGS: Flags = flagsOf({});

interface AppConfigState extends Flags {
  minVersionCode: number | null;
  connectorUrl: ConnectorUrlValue;
  fetchedAt: number | null;
  /**
   * The installed versionCode when the cache was written. After an upgrade it differs, and the
   * next refresh reads at once instead of waiting out the throttle, so flags the new build reads
   * (e.g. `activities`) aren't missing for up to {@link REFETCH_MS}. Null: an older cache.
   */
  cachedFor: number | null;
  snoozedAt: number | null;
}

function load(): AppConfigState {
  try {
    const raw = Storage.getItemSync(APP_CONFIG_KEY);
    const cache = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const snooze = Number(Storage.getItemSync(UPDATE_SNOOZE_KEY));
    return {
      minVersionCode: Number.isInteger(cache.minVersionCode) ? (cache.minVersionCode as number) : null,
      connectorUrl: connectorValueOf(cache.connectorUrl),
      ...flagsOf(cache),
      fetchedAt: typeof cache.fetchedAt === 'number' ? cache.fetchedAt : null,
      cachedFor: Number.isInteger(cache.cachedFor) ? (cache.cachedFor as number) : null,
      snoozedAt: Number.isFinite(snooze) && snooze > 0 ? snooze : null,
    };
  } catch {
    return { minVersionCode: null, connectorUrl: undefined, ...NO_FLAGS, fetchedAt: null, cachedFor: null, snoozedAt: null };
  }
}

export const useAppConfig = create<AppConfigState>()(() => load());

/**
 * Whether the server announced `flag`, as last read (outside React; in a component use
 * `useAppConfig((c) => c.flag)`). A new flag needs no export of its own: read it with this.
 */
export const serverHas = (flag: Flag): boolean => useAppConfig.getState()[flag];

/** Whether the server announced My foods (app-config `myFoods: true`), as last read. */
export const serverHasMyFoods = (): boolean => useAppConfig.getState().myFoods;

/** Whether the server announced ad-hoc workouts (app-config `activities: true`), as last read. */
export const serverHasActivities = (): boolean => useAppConfig.getState().activities;

/** Whether the server applies the gym heart-rate patch (app-config `gymHrPatch: true`), as last read. */
export const serverHasGymHrPatch = (): boolean => useAppConfig.getState().gymHrPatch;

/** Whether the server stores gym plate data (app-config `gymPlates: true`), as last read. */
export const serverHasGymPlates = (): boolean => useAppConfig.getState().gymPlates;
/** Whether the server has My recipes (app-config `userRecipes: true`), as last read. */
export const serverHasUserRecipes = (): boolean => useAppConfig.getState().userRecipes;

/** Whether the server reads order receipts (app-config `receiptPhoto: true`), as last read. */
export const serverHasReceiptPhoto = (): boolean => useAppConfig.getState().receiptPhoto;

/** Whether the server looks barcodes up (app-config `barcodeLookup: true`), as last read. */
export const serverHasBarcodeLookup = (): boolean => useAppConfig.getState().barcodeLookup;
/** Whether the server stores a workout's distance source (app-config `gpsDistance: true`), as last read. */
export const serverHasGpsDistance = (): boolean => useAppConfig.getState().gpsDistance;
/** Whether the server stores a session's effort rating (app-config `sessionEffort: true`), as last read. */
export const serverHasSessionEffort = (): boolean => useAppConfig.getState().sessionEffort;
/** Whether the server keeps sleep nights (app-config `sleepNights: true`), as last read. */
export const serverHasSleepNights = (): boolean => useAppConfig.getState().sleepNights;

/** Whether the server reads recipe photos (app-config `recipeImportPhoto: true`, with `userRecipes`), as last read. */
export const serverHasRecipeImportPhoto = (): boolean => {
  const s = useAppConfig.getState();
  return s.userRecipes && s.recipeImportPhoto;
};
/** Whether the server keeps body measurements (app-config `bodyMeasurements: true`), as last read. */
export const serverHasBodyMeasurements = (): boolean => useAppConfig.getState().bodyMeasurements;
/** Whether the server stores a session's repeat and routine fields (app-config `gymRepeats: true`), as last read. */
export const serverHasGymRepeats = (): boolean => useAppConfig.getState().gymRepeats;

/** Whether the server stores a profile's targets version (app-config `targetsVersion: true`), as last read. */
export const serverHasTargetsVersion = (): boolean => useAppConfig.getState().targetsVersion;
/** Whether the server stores the steps-ramp ceiling (app-config `stepRampCap: true`), as last read. */
export const serverHasStepRampCap = (): boolean => useAppConfig.getState().stepRampCap;

/** Whether the connector writes the user's own recipes (app-config `mcpRecipes: true`), as last read. */
export const serverHasMcpRecipes = (): boolean => useAppConfig.getState().mcpRecipes;
/** Whether the server has the connector's `recipes` area (app-config `mcpRecipesArea: true`), as last read. */
export const serverHasMcpRecipesArea = (): boolean => useAppConfig.getState().mcpRecipesArea;

/** Whether the server stores the food profile (app-config `foodProfile: true`), as last read. */
export const serverHasFoodProfile = (): boolean => useAppConfig.getState().foodProfile;

/** Whether the server stores the eating-disorder setting (app-config `eatingDisorderSafe: true`), as last read. */
export const serverHasEatingDisorderSafe = (): boolean => useAppConfig.getState().eatingDisorderSafe;
/** Whether the Claude connector logs water (app-config `mcpWater: true`), as last read: Changes by Claude then lists water items. */
export const serverHasMcpWater = (): boolean => useAppConfig.getState().mcpWater;
/** Whether the server stores the push-up rung (app-config `pushupRung: true`, a literal true), as last read. */
export const serverHasPushupRung = (): boolean => useAppConfig.getState().pushupRung;

/** Whether the server takes added and kept lifts (app-config `liftLibrary: true`, a literal true), as last read. */
export const serverHasLiftLibrary = (): boolean => useAppConfig.getState().liftLibrary;

/** Whether the server takes voice control part 2 (app-config `voiceControl: true`, a literal true), as last read. */
export const serverHasVoiceControl = (): boolean => useAppConfig.getState().voiceControl;
/** Whether the server takes the live snapshot's `variant` (app-config `liveVariant: true`), as last read. */
export const serverHasLiveVariant = (): boolean => useAppConfig.getState().liveVariant;
/** Whether the server takes `rate_set` in `accepts` (app-config `liveRateSet: true`, mcp-voice-control.md §13), as last read. */
export const serverHasLiveRateSet = (): boolean => useAppConfig.getState().liveRateSet;

/** Whether the server keeps saved warm-ups per lift (app-config `warmupTemplates: true`, warmup-templates.md §3), as last read. */
export const serverHasWarmupTemplates = (): boolean => useAppConfig.getState().warmupTemplates;

/** Whether the server takes the live snapshot's per-lift `unit` (app-config `liveLiftUnit: true`), as last read. */
export const serverHasLiveLiftUnit = (): boolean => useAppConfig.getState().liveLiftUnit;
/** Whether "Recent changes by Claude" lists and undoes past-session set edits (app-config `pastSetChanges: true`), as last read. */
export const serverHasPastSetChanges = (): boolean => useAppConfig.getState().pastSetChanges;
/** Whether the server checks Edit sets' `ifSetsRev` and keeps `setsRev` (app-config `setsPrecondition: true`), as last read. */
export const serverHasSetsPrecondition = (): boolean => useAppConfig.getState().setsPrecondition;
/** Whether the server has custom training plans and the session plan fields (app-config `trainingPlans: true`), as last read. */
export const serverHasTrainingPlans = (): boolean => useAppConfig.getState().trainingPlans;
/** Whether "Recent changes by Claude" lists usuals and My foods changes (app-config `claudeFoodChanges: true`), as last read. */
export const serverHasClaudeFoodChanges = (): boolean => useAppConfig.getState().claudeFoodChanges;

/** Whether the profile keeps synced preferences (app-config `preferences: true`), as last read. */
export const serverHasPreferences = (): boolean => useAppConfig.getState().preferences;
/** Whether the server has maintenance mode (app-config `maintenanceGoal: true`), as last read. */
export const serverHasMaintenanceGoal = (): boolean => useAppConfig.getState().maintenanceGoal;
/** Whether the server offers Claude's Food preferences area (app-config `foodProfileConnector: true`), as last read. */
export const serverHasFoodProfileConnector = (): boolean => useAppConfig.getState().foodProfileConnector;
/** Whether the server offers Claude's Weight goal area (app-config `goalConnector: true`), as last read. */
export const serverHasGoalConnector = (): boolean => useAppConfig.getState().goalConnector;
/** Whether the server builds data exports (app-config `dataExport: true`), as last read. */
export const serverHasDataExport = (): boolean => useAppConfig.getState().dataExport;
/** Whether the export also streams from GET (app-config `exportStream: true`, #1039), as last read. */
export const serverHasExportStream = (): boolean => useAppConfig.getState().exportStream;
/** Whether Claude can plan breaks (app-config `breakWrites: true`, mcp-plan-break.md), as last read. */
export const serverHasBreakWrites = (): boolean => useAppConfig.getState().breakWrites;
/** Whether the server offers planned breaks (app-config `pauses: true`, #981), as last read. */
export const serverHasPauses = (): boolean => useAppConfig.getState().pauses;
/** Whether the server reads package photos (app-config `packagePhoto: true`), as last read. */
export const serverHasPackagePhoto = (): boolean => useAppConfig.getState().packagePhoto;
/** Whether the server keeps a set's `eased` (app-config `easedSets: true`, eased-sets.md §6), as last read. */
export const serverHasEasedSets = (): boolean => useAppConfig.getState().easedSets;
/** Whether plans carry per-week reps (app-config `planWeekReps: true`, plan-week-values.md §3), as last read. */
export const serverHasPlanWeekReps = (): boolean => useAppConfig.getState().planWeekReps;
/** Whether the server keeps day tags (app-config `dayTags: true`), as last read. */
export const serverHasDayTags = (): boolean => useAppConfig.getState().dayTags;
/** Whether the server stores a gym's setup notes (app-config `setupNotes: true`), as last read. */
export const serverHasSetupNotes = (): boolean => useAppConfig.getState().setupNotes;
/** Whether the server stores set effort and tags (app-config `setEffort: true`), as last read. */
export const serverHasSetEffort = (): boolean => useAppConfig.getState().setEffort;
/** Whether the server takes supersets (app-config `supersets: true`), as last read. */
export const serverHasSupersets = (): boolean => useAppConfig.getState().supersets;
/** Whether the server takes imported lift history (app-config `liftImport: true`), as last read. */
export const serverHasLiftImport = (): boolean => useAppConfig.getState().liftImport;
/** Whether the server imports recipes from a link (app-config `recipeImportUrl: true`, with `userRecipes`), as last read. */
export const serverHasRecipeImportUrl = (): boolean => {
  const s = useAppConfig.getState();
  return s.userRecipes && s.recipeImportUrl;
};

/** Whether the server takes live gym snapshots and voice commands (app-config `liveCommands: true`), as last read. */
export const serverHasLiveCommands = (): boolean => useAppConfig.getState().liveCommands;
/** Whether the server marks guessed item amounts (app-config `amountQuestions: true`), as last read. */
export const serverHasAmountQuestions = (): boolean => useAppConfig.getState().amountQuestions;

/** Whether the server stores a recipe's `source` (recipe-import.md §1): any import flag announces it. */
export const serverHasRecipeSource = (): boolean => serverHasRecipeImportPhoto() || serverHasRecipeImportUrl();

const shouldFetch = (last: number | null, at: number) => last == null || at - last >= REFETCH_MS || at < last;

/** The cache was written by another build (an upgrade, or a cache from before this field). */
export function cacheFromOtherBuild(cachedFor: number | null, installed: number | null): boolean {
  return installed != null && cachedFor !== installed;
}

/** The installed build's versionCode (Android's integer build number), or null when unknown. */
export function versionCodeOf(nativeBuildVersion: string | null | undefined): number | null {
  const n = Number(nativeBuildVersion);
  return nativeBuildVersion && Number.isInteger(n) && n >= 0 ? n : null;
}

export function installedVersionCode(): number | null {
  return versionCodeOf(Application.nativeBuildVersion);
}

/** A build below the server's minimum. An unknown build or no minimum never prompts. */
export function needsUpdate(installed: number | null, minVersionCode: number | null): boolean {
  return installed != null && minVersionCode != null && installed < minVersionCode;
}

/** Whether to show the prompt now: needed, and not snoozed in the last day. */
export function showUpdatePrompt(
  installed: number | null,
  s: Pick<AppConfigState, 'minVersionCode' | 'snoozedAt'>,
  at: number,
): boolean {
  if (!needsUpdate(installed, s.minVersionCode)) return false;
  return s.snoozedAt == null || at - s.snoozedAt >= SNOOZE_MS || at < s.snoozedAt;
}

let inFlight: Promise<void> | null = null;

/** Reads /api/app-config when due (no token: it's public). A failure keeps the cached value. */
export function refreshAppConfig(opts: { force?: boolean } = {}): Promise<void> {
  if (inFlight) return inFlight;
  const t = now();
  const installed = installedVersionCode();
  const { fetchedAt, cachedFor } = useAppConfig.getState();
  if (!opts.force && !cacheFromOtherBuild(cachedFor, installed) && !shouldFetch(fetchedAt, t)) return Promise.resolve();
  inFlight = (async () => {
    try {
      const body = await apiFetch('/api/app-config', { schema: AppConfigSchema, auth: false, handleAuthErrors: false });
      const connectorUrl = connectorValueOf(body.connectorUrl);
      // Only a literal true turns a flag on; absent (an older server) or anything else is off
      const flags = flagsOf(body);
      useAppConfig.setState({ minVersionCode: body.minVersionCode, connectorUrl, ...flags, fetchedAt: t, cachedFor: installed });
      try {
        Storage.setItemSync(
          APP_CONFIG_KEY,
          JSON.stringify({ minVersionCode: body.minVersionCode, connectorUrl, ...flags, fetchedAt: t, cachedFor: installed }),
        );
      } catch {
        // cache only
      }
    } catch {
      // offline or not deployed yet: keep what we have
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function snoozeUpdatePrompt(at: number): void {
  useAppConfig.setState({ snoozedAt: at });
  try {
    Storage.setItemSync(UPDATE_SNOOZE_KEY, String(at));
  } catch {
    // only this run
  }
}

/** Tests: forget everything. */
export function resetAppConfig(): void {
  try {
    Storage.removeItemSync(APP_CONFIG_KEY);
    Storage.removeItemSync(UPDATE_SNOOZE_KEY);
  } catch {
    // ignore
  }
  useAppConfig.setState({ minVersionCode: null, connectorUrl: undefined, ...NO_FLAGS, fetchedAt: null, cachedFor: null, snoozedAt: null });
}
