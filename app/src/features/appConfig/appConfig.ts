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
  .object({ minVersionCode: z.number().int().nonnegative().nullable(), connectorUrl: z.unknown().optional(), myFoods: z.unknown().optional(), activities: z.unknown().optional(), gymHrPatch: z.unknown().optional(), gymPlates: z.unknown().optional(), userRecipes: z.unknown().optional(), receiptPhoto: z.unknown().optional(), barcodeLookup: z.unknown().optional(), gpsDistance: z.unknown().optional(), sessionEffort: z.unknown().optional(), sleepNights: z.unknown().optional(), recipeImportPhoto: z.unknown().optional(), bodyMeasurements: z.unknown().optional(), gymRepeats: z.unknown().optional(), recipeImportUrl: z.unknown().optional(), liveCommands: z.unknown().optional(), targetsVersion: z.unknown().optional(), amountQuestions: z.unknown().optional(), stepRampCap: z.unknown().optional(), mcpRecipes: z.unknown().optional(), mcpRecipesArea: z.unknown().optional(), foodProfile: z.unknown().optional(), eatingDisorderSafe: z.unknown().optional(), mcpWater: z.unknown().optional(), pushupRung: z.unknown().optional(), liftLibrary: z.unknown().optional(), voiceControl: z.unknown().optional(), liveVariant: z.unknown().optional(), liveLiftUnit: z.unknown().optional(), pastSetChanges: z.unknown().optional(), setsPrecondition: z.unknown().optional(), trainingPlans: z.unknown().optional(), claudeFoodChanges: z.unknown().optional(), preferences: z.unknown().optional(), maintenanceGoal: z.unknown().optional(), foodProfileConnector: z.unknown().optional(), goalConnector: z.unknown().optional(), dataExport: z.unknown().optional(), exportStream: z.unknown().optional(), breakWrites: z.unknown().optional(), pauses: z.unknown().optional() })
  .passthrough();

/**
 * The Claude connector's address from the server: a string, `null` (the connector is off), or
 * `undefined` (not sent: an older server, or never read). Only a string or null is kept.
 */
export type ConnectorUrlValue = string | null | undefined;

const connectorValueOf = (v: unknown): ConnectorUrlValue => (typeof v === 'string' || v === null ? v : undefined);

interface AppConfigState {
  minVersionCode: number | null;
  connectorUrl: ConnectorUrlValue;
  /**
   * The server takes "My foods" and label nutrients (my-foods.md §6). Until it says so, the app
   * hides My foods and never sends `food` or `nutrients` (an older server refuses unknown keys).
   */
  myFoods: boolean;
  /** The server takes ad-hoc workouts (activity-session, docs/contracts/activity.md): only then the app offers them. */
  activities: boolean;
  /** The server applies the gym heart-rate patch (activity.md §2: setHeartRates, cardioEnrichment). */
  gymHrPatch: boolean;
  /** The server stores the gym `plates` field (gym.md, "Plates"): only then the app shows plate math. */
  gymPlates: boolean;
  /** The server has My recipes (user-recipes.md §7: `userRecipes`). */
  userRecipes: boolean;
  /** The server reads order receipts (photo.md, mode=receipt): only then the photo screen offers Receipt. */
  receiptPhoto: boolean;
  /** The server looks barcodes up (foods-barcode.md §5): only then the app offers Scan a barcode. */
  barcodeLookup: boolean;
  /** The server stores a workout's `distanceSource` (activity.md §1a: `gpsDistance`): only then GPS distance is offered. */
  gpsDistance: boolean;
  /** The server stores a session's `effort` (session-effort.md §3: `sessionEffort`): only then the app asks for it. */
  sessionEffort: boolean;
  /** The server keeps sleep nights (sleep.md §5: `sleepNights`): only then Sleep from your watch is offered and sleep syncs. */
  sleepNights: boolean;
  /** The server reads recipe photos (recipe-import.md §2, mode=recipe): only with `userRecipes`. */
  recipeImportPhoto: boolean;
  /** The server keeps body measurements (body-measurements.md: `bodyMeasurements`): only then Progress › Body offers them and they sync. */
  bodyMeasurements: boolean;
  /** The server stores a session's `repeatOf`, `routineId` and `routineName` (gym-repeats.md §6: `gymRepeats`): only then the app sends and asks for them. */
  gymRepeats: boolean;
  /** The server imports recipes from a link (recipe-import.md §5, `POST /api/recipes/import`): only with `userRecipes`. */
  recipeImportUrl: boolean;
  /** The server takes live gym snapshots and voice commands (mcp-live-gym.md §4, §9: `liveCommands`): only then the gym day publishes and polls, and the app asks Changes by Claude for gym items (§8a). */
  liveCommands: boolean;
  /** The server stores a profile's `targetsVersion` (targets-v2.md §6): only then the app sends it, offers the update and sets new users up on version 2. */
  targetsVersion: boolean;
  /** The server marks guessed item amounts (portion-questions.md: `amountQuestions`): only then the app asks "About how much?". */
  amountQuestions: boolean;
  /** The server stores the user's steps-ramp ceiling (profile.md `stepRampCap`): only then Settings offers it and the app sends it. */
  stepRampCap: boolean;
  /** The connector can write the user's own recipes (#650): only then Changes by Claude asks for recipe changes (?include=recipes; an older server answers 400). */
  mcpRecipes: boolean;
  /** The server has the connector's `recipes` area (#627): only then Claude access shows the Recipes row and ever sends a `recipes` level (an older server refuses the key). */
  mcpRecipesArea: boolean;
  /** The server stores the user's food profile (food-profile.md): only then Settings offers the food questions and the app calls /api/me/food-profile. */
  foodProfile: boolean;
  /** The server stores the profile's `eatingDisorderSafe` (profile.md): only then Settings offers it and the app sends it. */
  eatingDisorderSafe: boolean;
  /** The Claude connector logs water (mcp-write.md req. 22, server #578): only then Changes by Claude asks for water items (`include=water`). */
  mcpWater: boolean;
  /** The server stores the push-up ladder's rung (profile.md `pushupRung`): only then the app syncs it. */
  pushupRung: boolean;
  /** The server takes added lifts and kept lifts (gym.md "App switch": `liftLibrary`, a literal true): only then "Add a lift" shows and kept lifts sync. */
  liftLibrary: boolean;
  /** The server takes the live snapshot's `accepts` and serves start requests (mcp-voice-control.md §9: `voiceControl`, a literal true). */
  voiceControl: boolean;
  /** The server takes the live snapshot's optional `variant` (mcp-live-gym.md §2: `liveVariant`, a literal true). */
  liveVariant: boolean;
  /** The server takes the live snapshot's per-lift `unit` (mcp-live-gym.md §2a: `liveLiftUnit`, a literal true). */
  liveLiftUnit: boolean;
  /** Claude's past-session set edits are in "Recent changes by Claude" and undoable (mcp-past-sets.md §4: `pastSetChanges`, a literal true). */
  pastSetChanges: boolean;
  /** The server checks Edit sets' `ifSetsRev` and answers `setsRev` (gym.md workout-sessions: `setsPrecondition`, a literal true). */
  setsPrecondition: boolean;
  /** The server has custom training plans and the session plan fields (training-plans.md §7: `trainingPlans`, a literal true): only then plans sync and Start follows the active plan. */
  trainingPlans: boolean;
  /** "Recent changes by Claude" lists usuals and My foods changes (mcp-food-tools.md §5: `claudeFoodChanges`, a literal true). */
  claudeFoodChanges: boolean;
  /** The profile keeps synced preferences (preferences.md §7: `preferences`, a literal true): only then the app sends and reads them. */
  preferences: boolean;
  /** Maintenance mode (maintenance.md §5: `maintenanceGoal`, a literal true): only then the app sends `goal` and uses the goal check-in. */
  maintenanceGoal: boolean;
  /** Claude's Food preferences area (mcp-food-profile.md §1: `foodProfileConnector`, a literal true): only then the app asks for it. */
  foodProfileConnector: boolean;
  /** Claude's Weight goal area (mcp-set-goal.md §1: `goalConnector`, a literal true): only then the app asks for it. */
  goalConnector: boolean;
  /** The server builds data exports (export.md §4: `dataExport`, a literal true): only then Settings › Account shows "Export my data". */
  dataExport: boolean;
  /** The export also streams from `GET /api/me/export` (#1039: `exportStream`, a literal true): only then the app downloads it natively. */
  exportStream: boolean;
  /** Claude's break changes (mcp-plan-break.md §1: `breakWrites`, a literal true): only then the app asks for them. */
  breakWrites: boolean;
  /** Planned breaks (pauses.md §1: `pauses`, a literal true): only then the type syncs and the app offers breaks. */
  pauses: boolean;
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
    const cache = raw ? (JSON.parse(raw) as { minVersionCode?: unknown; connectorUrl?: unknown; myFoods?: unknown; activities?: unknown; gymHrPatch?: unknown; gymPlates?: unknown; userRecipes?: unknown; receiptPhoto?: unknown; barcodeLookup?: unknown; gpsDistance?: unknown; sessionEffort?: unknown; sleepNights?: unknown; recipeImportPhoto?: unknown; bodyMeasurements?: unknown; gymRepeats?: unknown; recipeImportUrl?: unknown; liveCommands?: unknown; targetsVersion?: unknown; amountQuestions?: unknown; stepRampCap?: unknown; mcpRecipes?: unknown; mcpRecipesArea?: unknown; foodProfile?: unknown; eatingDisorderSafe?: unknown; mcpWater?: unknown; pushupRung?: unknown; liftLibrary?: unknown; voiceControl?: unknown; liveVariant?: unknown; liveLiftUnit?: unknown; pastSetChanges?: unknown; setsPrecondition?: unknown; trainingPlans?: unknown; claudeFoodChanges?: unknown; preferences?: unknown; maintenanceGoal?: unknown; foodProfileConnector?: unknown; goalConnector?: unknown; dataExport?: unknown; exportStream?: unknown; breakWrites?: unknown; pauses?: unknown; fetchedAt?: unknown; cachedFor?: unknown }) : {};
    const snooze = Number(Storage.getItemSync(UPDATE_SNOOZE_KEY));
    return {
      minVersionCode: Number.isInteger(cache.minVersionCode) ? (cache.minVersionCode as number) : null,
      connectorUrl: connectorValueOf(cache.connectorUrl),
      myFoods: cache.myFoods === true,
      activities: cache.activities === true,
      gymHrPatch: cache.gymHrPatch === true,
      gymPlates: cache.gymPlates === true,
      userRecipes: cache.userRecipes === true,
      receiptPhoto: cache.receiptPhoto === true,
      barcodeLookup: cache.barcodeLookup === true,
      gpsDistance: cache.gpsDistance === true,
      sessionEffort: cache.sessionEffort === true,
      sleepNights: cache.sleepNights === true,
      recipeImportPhoto: cache.recipeImportPhoto === true,
      bodyMeasurements: cache.bodyMeasurements === true,
      gymRepeats: cache.gymRepeats === true,
      recipeImportUrl: cache.recipeImportUrl === true,
      liveCommands: cache.liveCommands === true,
      targetsVersion: cache.targetsVersion === true,
      amountQuestions: cache.amountQuestions === true,
      stepRampCap: cache.stepRampCap === true,
      mcpRecipes: cache.mcpRecipes === true,
      mcpRecipesArea: cache.mcpRecipesArea === true,
      foodProfile: cache.foodProfile === true,
      eatingDisorderSafe: cache.eatingDisorderSafe === true,
      mcpWater: cache.mcpWater === true,
      pushupRung: cache.pushupRung === true,
      liftLibrary: cache.liftLibrary === true,
      voiceControl: cache.voiceControl === true,
      liveVariant: cache.liveVariant === true,
      liveLiftUnit: cache.liveLiftUnit === true,
      pastSetChanges: cache.pastSetChanges === true,
      setsPrecondition: cache.setsPrecondition === true,
      trainingPlans: cache.trainingPlans === true,
      claudeFoodChanges: cache.claudeFoodChanges === true,
      preferences: cache.preferences === true,
      maintenanceGoal: cache.maintenanceGoal === true,
      foodProfileConnector: cache.foodProfileConnector === true,
      goalConnector: cache.goalConnector === true,
      dataExport: cache.dataExport === true,
      exportStream: cache.exportStream === true,
      breakWrites: cache.breakWrites === true,
      pauses: cache.pauses === true,
      fetchedAt: typeof cache.fetchedAt === 'number' ? cache.fetchedAt : null,
      cachedFor: Number.isInteger(cache.cachedFor) ? (cache.cachedFor as number) : null,
      snoozedAt: Number.isFinite(snooze) && snooze > 0 ? snooze : null,
    };
  } catch {
    return { minVersionCode: null, connectorUrl: undefined, myFoods: false, activities: false, gymHrPatch: false, gymPlates: false, userRecipes: false, receiptPhoto: false, barcodeLookup: false, gpsDistance: false, sessionEffort: false, sleepNights: false, recipeImportPhoto: false, bodyMeasurements: false, gymRepeats: false, recipeImportUrl: false, liveCommands: false, targetsVersion: false, amountQuestions: false, stepRampCap: false, mcpRecipes: false, mcpRecipesArea: false, foodProfile: false, eatingDisorderSafe: false, mcpWater: false, pushupRung: false, liftLibrary: false, voiceControl: false, liveVariant: false, liveLiftUnit: false, pastSetChanges: false, setsPrecondition: false, trainingPlans: false, claudeFoodChanges: false, preferences: false, maintenanceGoal: false, foodProfileConnector: false, goalConnector: false, dataExport: false, exportStream: false, breakWrites: false, pauses: false, fetchedAt: null, cachedFor: null, snoozedAt: null };
  }
}

export const useAppConfig = create<AppConfigState>()(() => load());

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
      // Only a literal true turns it on; absent (an older server) or anything else is off
      const myFoods = body.myFoods === true;
      const activities = body.activities === true;
      const gymHrPatch = body.gymHrPatch === true;
      const gymPlates = body.gymPlates === true;
      const userRecipes = body.userRecipes === true;
      const receiptPhoto = body.receiptPhoto === true;
      const barcodeLookup = body.barcodeLookup === true;
      const gpsDistance = body.gpsDistance === true;
      const sessionEffort = body.sessionEffort === true;
      const sleepNights = body.sleepNights === true;
      const recipeImportPhoto = body.recipeImportPhoto === true;
      const bodyMeasurements = body.bodyMeasurements === true;
      const gymRepeats = body.gymRepeats === true;
      const recipeImportUrl = body.recipeImportUrl === true;
      const liveCommands = body.liveCommands === true;
      const targetsVersion = body.targetsVersion === true;
      const amountQuestions = body.amountQuestions === true;
      const stepRampCap = body.stepRampCap === true;
      const mcpRecipes = body.mcpRecipes === true;
      const foodProfile = body.foodProfile === true;
      const mcpRecipesArea = body.mcpRecipesArea === true;
      const eatingDisorderSafe = body.eatingDisorderSafe === true;
      const mcpWater = body.mcpWater === true;
      const pushupRung = body.pushupRung === true;
      const liftLibrary = body.liftLibrary === true;
      const voiceControl = body.voiceControl === true;
      const liveVariant = body.liveVariant === true;
      const liveLiftUnit = body.liveLiftUnit === true;
      const pastSetChanges = body.pastSetChanges === true;
      const setsPrecondition = body.setsPrecondition === true;
      const trainingPlans = body.trainingPlans === true;
      const claudeFoodChanges = body.claudeFoodChanges === true;
      const preferences = body.preferences === true;
      const maintenanceGoal = body.maintenanceGoal === true;
      const foodProfileConnector = body.foodProfileConnector === true;
      const goalConnector = body.goalConnector === true;
      const dataExport = body.dataExport === true;
      const exportStream = body.exportStream === true;
      const breakWrites = body.breakWrites === true;
      const pauses = body.pauses === true;
      useAppConfig.setState({ minVersionCode: body.minVersionCode, connectorUrl, myFoods, activities, gymHrPatch, gymPlates, userRecipes, receiptPhoto, barcodeLookup, gpsDistance, sessionEffort, sleepNights, recipeImportPhoto, bodyMeasurements, gymRepeats, recipeImportUrl, liveCommands, targetsVersion, amountQuestions, stepRampCap, mcpRecipes, mcpRecipesArea, foodProfile, eatingDisorderSafe, mcpWater, pushupRung, liftLibrary, voiceControl, liveVariant, liveLiftUnit, pastSetChanges, setsPrecondition, trainingPlans, claudeFoodChanges, preferences, maintenanceGoal, foodProfileConnector, goalConnector, dataExport, exportStream, breakWrites, pauses, fetchedAt: t, cachedFor: installed });
      try {
        Storage.setItemSync(
          APP_CONFIG_KEY,
          JSON.stringify({ minVersionCode: body.minVersionCode, connectorUrl, myFoods, activities, gymHrPatch, gymPlates, userRecipes, receiptPhoto, barcodeLookup, gpsDistance, sessionEffort, sleepNights, recipeImportPhoto, bodyMeasurements, gymRepeats, recipeImportUrl, liveCommands, targetsVersion, amountQuestions, stepRampCap, mcpRecipes, mcpRecipesArea, foodProfile, eatingDisorderSafe, mcpWater, pushupRung, liftLibrary, voiceControl, liveVariant, liveLiftUnit, pastSetChanges, setsPrecondition, trainingPlans, claudeFoodChanges, preferences, maintenanceGoal, foodProfileConnector, goalConnector, dataExport, exportStream, breakWrites, pauses, fetchedAt: t, cachedFor: installed }),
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
  useAppConfig.setState({ minVersionCode: null, connectorUrl: undefined, myFoods: false, activities: false, gymHrPatch: false, gymPlates: false, userRecipes: false, receiptPhoto: false, barcodeLookup: false, gpsDistance: false, sessionEffort: false, sleepNights: false, recipeImportPhoto: false, bodyMeasurements: false, gymRepeats: false, recipeImportUrl: false, liveCommands: false, targetsVersion: false, amountQuestions: false, stepRampCap: false, mcpRecipes: false, mcpRecipesArea: false, foodProfile: false, eatingDisorderSafe: false, mcpWater: false, pushupRung: false, liftLibrary: false, voiceControl: false, liveVariant: false, liveLiftUnit: false, pastSetChanges: false, setsPrecondition: false, trainingPlans: false, claudeFoodChanges: false, preferences: false, maintenanceGoal: false, foodProfileConnector: false, goalConnector: false, dataExport: false, exportStream: false, breakWrites: false, pauses: false, fetchedAt: null, cachedFor: null, snoozedAt: null });
}
