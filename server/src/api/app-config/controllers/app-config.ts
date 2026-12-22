import type { McpPluginConfig } from '../../../plugins/end-users-mcp/server/config';
import { connectorUrl } from '../../../lib/connector-url';
import { foodProfileOn } from '../../../lib/food-profile';
import { breakWritesOn, foodProfileConnectorOn, goalConnectorOn } from '../../../lib/mcp-areas';
import { offFakeOn } from '../../../lib/off-fake';
import { offContact } from '../../../services/off';

/**
 * GET /api/app-config: what every app build reads, signed in or not. The same for everyone, so
 * `public, max-age=300` (src/middlewares/cache-control.ts lets this route keep it) and no cookie.
 * - `minVersionCode`: the oldest app build that may run (the admin sets it);
 * - `connectorUrl`: the Claude connector's address, or null while it's off (src/lib/connector-url.ts),
 *   so moving it needs no app release. From the server's config only, never the request;
 * - `myFoods`: this server takes "My foods" and label nutrients (my-foods.md §6), so the app may
 *   send `food` and `nutrients`;
 * - `activities`: this server takes activity sessions and the gym-session `enrichment`, `startedAt`
 *   and `doneAt` (activity.md §5), so the app may offer workouts and Health Connect import;
 * - `recipeImportPhoto`: this server reads a printed recipe from a photo (recipe-import.md §2:
 *   `mode=recipe`) and keeps a recipe's `source`; announced only with `userRecipes`;
 * - `recipeImportUrl`: this server imports a recipe from a link (recipe-import.md §5);
 * - `userRecipes`: this server keeps users' own private recipes (user-recipes.md), so the app may
 *   offer "New recipe";
 * - `sessionEffort`: this server stores a session's 0–10 `effort` (session-effort.md), so the app may
 *   ask "how hard was it overall?";
 * - `sleepNights`: this server keeps a night's sleep totals from Health Connect (sleep.md), so the app
 *   may offer sleep;
 * - `bodyMeasurements`: this server keeps body measurements (body-measurements.md), so the app may
 *   offer the Body card;
 * - `gymRepeats`: workout sessions take `repeatOf`, `routineId` and `routineName` (gym-repeats.md), so
 *   the app may send them;
 * - `easedSets`: workout sets keep `eased` (omit-keeps) and skips take `sore` (eased-sets.md), so the
 *   app may offer a lighter set;
 * - `targetsVersion`: the profile stores `targetsVersion` with omit-keeps on PUT (targets-v2.md), so
 *   the app may offer "Update my targets?" and set new users up on version 2;
 * - `stepRampCap`: the profile stores the user's steps ramp ceiling with omit-keeps on PUT
 *   (profile.md), so the app may offer the setting;
 * - `gpsDistance`: this server stores an activity's `distanceSource` (activity.md §1a), so the app
 *   may send it with `distanceM`;
 * - `gymPlates`: this server stores a gym's `plates` with its rules (gym.md "Plates"), so the app may
 *   offer plate math;
 * - `receiptPhoto`: this server reads order receipts (photo.md "Receipt photos": `mode=receipt`,
 *   `allowReceipt`, `photoKind`), so the app may offer the Receipt toggle;
 * - `barcodeLookup`: this server looks foods up by barcode at Open Food Facts (foods-barcode.md), so
 *   the app may show the barcode button. Only while NOKARU_OFF_CONTACT (or, locally, OFF_FAKE) is set;
 *   absent otherwise;
 * - `gymHrPatch`: this server takes the heart-rate patches on a gym session (activity.md §2,
 *   `setHeartRates` and `cardioEnrichment`), so the app sends those instead of whole arrays;
 * - `liveCommands`: this server takes the live gym snapshot and serves its commands (mcp-live-gym.md
 *   §2–§4), so the app may publish and poll while a workout is open;
 * - `amountQuestions`: this server's estimates mark meal items whose amount was guessed
 *   (`amountGuess`, portion-questions.md) and its writes keep the flag, so the app may ask "About
 *   how much?";
 * - `eatingDisorderSafe`: the profile stores the eating-disorder setting with omit-keeps on PUT
 *   (profile.md), so the app may offer it;
 * - `foodProfile`: this server keeps the food profile (food-profile.md §4), so the app may show the
 *   food questions. Only while FOOD_PROFILE_LIVE is on (on once the privacy line is live); absent
 *   otherwise, and the endpoints answer 404;
 * - `mcpRecipesArea`: this server has the connector's `recipes` area (mcp-recipes.md §1), so the app
 *   may show its row and send `recipes` in a grant's levels (a server without it refuses the key);
 * - `mcpWater`: Claude's changes include water items with `?include=water` (mcp-write.md req. 22), so
 *   the app may ask for them and offer their Undo;
 * - `mcpRecipes`: Claude can create, edit and delete the user's own recipes (mcp-recipes.md §4), and
 *   `GET /api/me/claude-changes?include=recipes` lists those changes, with Undo;
 * - `pushupRung`: the profile stores the push-up ladder's surface with omit-keeps on PUT (profile.md
 *   `pushupRung`), so the app may send it, and the connector can read and set it;
 * - `liftLibrary`: this server takes added slots and kept lifts (gym.md "Lift library", 1.9), so the
 *   app may show "Add a lift" and sync kept lifts;
 * - `voiceControl`: this server takes the snapshot's `accepts` and serves start requests
 *   (mcp-voice-control.md §9), so the app sends `accepts` and asks for a start request only with it;
 * - `liveVariant`: this server takes the snapshot's optional `variant` (mcp-live-gym.md §2), so the
 *   app sends `variant` only with it (an older server's strict snapshot schema would 400 it);
 * - `pastSetChanges`: `GET /api/me/claude-changes?include=workout_sets` lists Claude's past-session
 *   set edits, with Undo (mcp-past-sets.md §4), so the app may ask for them;
 * - `setsPrecondition`: a session PUT with `sets` takes `ifSetsRev` and answers 409 `stale_sets` when
 *   the sets changed since (gym.md `setsRev`), so the app may send it;
 * - `trainingPlans`: this server has the training-plans type and takes a session's plan fields
 *   (training-plans.md §5, §12 PR 3), so a plan-supporting app may run the active plan and send them.
 */
export default {
  async find(ctx: { body: unknown }) {
    const row = (await strapi.db.query('api::app-config.app-config').findOne({ select: ['minVersionCode'] })) as { minVersionCode?: number | null } | null;
    const min = row?.minVersionCode;
    ctx.body = {
      minVersionCode: typeof min === 'number' ? min : null,
      myFoods: true,
      activities: true,
      gymHrPatch: true,
      userRecipes: true,
      recipeImportPhoto: true,
      recipeImportUrl: true,
      gymPlates: true,
      receiptPhoto: true,
      gpsDistance: true,
      sessionEffort: true,
      sleepNights: true,
      bodyMeasurements: true,
      gymRepeats: true,
      easedSets: true,
      targetsVersion: true,
      liveCommands: true,
      amountQuestions: true,
      stepRampCap: true,
      eatingDisorderSafe: true,
      mcpRecipesArea: true,
      mcpWater: true,
      mcpRecipes: true,
      pushupRung: true,
      liftLibrary: true,
      voiceControl: true,
      liveVariant: true,
      pastSetChanges: true,
      setsPrecondition: true,
      trainingPlans: true,
      // mcp-food-tools.md §5: "Recent changes by Claude" lists usual and My food changes with include
      claudeFoodChanges: true,
      // preferences.md §7: the synced preferences object on the profile
      preferences: true,
      // mcp-live-gym.md §2a: the live snapshot may carry each lift's own unit
      liveLiftUnit: true,
      // recipe-equipment.md (#959): recipe equipment, keepsDays and freezes, and their filters
      recipeEquipment: true,
      // maintenance.md (#958): the profile's goal fields and the goal check-in
      maintenanceGoal: true,
      // gym.md "Imported sessions" (#955): importedFrom and POST /api/workout-sessions/import
      liftImport: true,
      // day-tags.md §5: /api/day-tags, the two tag areas and `include=day_tags` on Claude's changes
      dayTags: true,
      // export.md §4: POST /api/me/export
      dataExport: true,
      // #950 (gym.md "Set effort and tags"): sets may carry `effort` and `tag`
      setEffort: true,
      // gym.md "Setup notes": a gym's per-lift setup notes, on get_gym and set_setup_note
      setupNotes: true,
      // plan-week-values.md (#1003): repsByWeek and lighterLoadPct on plans
      planWeekReps: true,
      // supersets.md (#956): plan and session groups, and the live snapshot's exercises[].group
      supersets: true,
      // package-photos.md (#952): mode=package and the barcode lookup's myFoods check
      packagePhoto: true,
      // export.md §1 (#1039): GET /api/me/export, for the app's native file download
      exportStream: true,
      // pauses.md §1 (#981): the synced pauses type, and the check-in and ramp holds
      pauses: true,
      // mcp-voice-control.md §13 (#950): the snapshot's `rate_set` and a set's rating, after the app's #1158
      liveRateSet: true,
      // warmup-templates.md §3 (#976): the synced warm-up templates type, after the app's #1185 and #1186
      warmupTemplates: true,
      ...(offContact() || offFakeOn() ? { barcodeLookup: true as const } : {}),
      ...(foodProfileOn() ? { foodProfile: true as const } : {}),
      // mcp-food-profile.md §1: the Settings row for Claude's food-profile area, only with both switches on
      ...(foodProfileConnectorOn() ? { foodProfileConnector: true as const } : {}),
      // mcp-set-goal.md §1: the Claude access row for the weight goal, only with GOAL_CONNECTOR on
      ...(goalConnectorOn() ? { goalConnector: true as const } : {}),
      // mcp-plan-break.md §1: Claude's break writes, only with BREAK_WRITES_LIVE on
      ...(breakWritesOn() ? { breakWrites: true as const } : {}),
      connectorUrl: connectorUrl(strapi.config.get('plugin::end-users-mcp') as Partial<McpPluginConfig> | undefined),
    };
  },
};
