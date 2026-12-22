/**
 * The flags `GET /api/app-config` answers on every server (#1081): one per line, sorted, so a
 * feature PR adds its own line and two PRs adding different flags merge cleanly. The app-config
 * tests (notices.test.ts, nokaru-admin-notices.test.ts) build their exact expected answer from it,
 * so this is the one "no unexpected flags" list. A flag behind a code switch isn't here: it's in
 * `switchedFlags`, from its own switch.
 */
import { foodProfileOn } from '../../src/lib/food-profile';
import { breakWritesOn, foodProfileConnectorOn, goalConnectorOn } from '../../src/lib/mcp-areas';

export const SHIPPED_FLAGS = [
  'activities',
  'amountQuestions',
  'bodyMeasurements',
  'claudeFoodChanges',
  'dataExport',
  'dayTags',
  'easedSets',
  'eatingDisorderSafe',
  'exportStream',
  'gpsDistance',
  'gymHrPatch',
  'gymPlates',
  'gymRepeats',
  'liftImport',
  'liftLibrary',
  'liveCommands',
  'liveLiftUnit',
  'liveRateSet',
  'liveVariant',
  'maintenanceGoal',
  'mcpRecipes',
  'mcpRecipesArea',
  'mcpWater',
  'myFoods',
  'packagePhoto',
  'pastSetChanges',
  'pauses',
  'planWeekReps',
  'preferences',
  'pushupRung',
  'receiptPhoto',
  'recipeEquipment',
  'recipeImportPhoto',
  'recipeImportUrl',
  'sessionEffort',
  'setEffort',
  'setsPrecondition',
  'setupNotes',
  'sleepNights',
  'stepRampCap',
  'supersets',
  'targetsVersion',
  'trainingPlans',
  'userRecipes',
  'voiceControl',
  'warmupTemplates',
] as const;

/** The code-switched flags, as the switches stand now (the test's src copy, flipped with dist's). */
export const switchedFlags = (): Record<string, true> => ({
  ...(foodProfileOn() ? { foodProfile: true as const } : {}),
  // mcp-food-profile.md §1: the Claude access row, with the food profile and FOOD_PROFILE_CONNECTOR on
  ...(foodProfileConnectorOn() ? { foodProfileConnector: true as const } : {}),
  // mcp-set-goal.md §1: with GOAL_CONNECTOR on
  ...(goalConnectorOn() ? { goalConnector: true as const } : {}),
  // mcp-plan-break.md §1: with BREAK_WRITES_LIVE on
  ...(breakWritesOn() ? { breakWrites: true as const } : {}),
});

/** The whole answer: the flags, the switched ones, the stored minVersionCode, and connectorUrl (null in tests). */
export const appConfigAnswer = (minVersionCode: number | null): Record<string, unknown> => ({
  minVersionCode,
  ...Object.fromEntries(SHIPPED_FLAGS.map((f) => [f, true])),
  ...switchedFlags(),
  connectorUrl: null,
});
