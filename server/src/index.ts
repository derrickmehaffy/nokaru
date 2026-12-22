import type { Core } from '@strapi/strapi';
import { setRateStore } from './plugins/end-users-mcp/server/lib/rate-limit';
import { consumeRate } from './lib/shared-attempts';

import { limitAuthSends } from './auth/email-send-limits';
import { ensureAuthSettings } from './bootstrap/auth-settings';
import { registerNokaruEmails, routeAuthEmails } from './emails/senders';
import { approvedEmailMiddleware } from './emails/senders/approved';
import { seedDevAdmin } from './bootstrap/dev-admin';
import { ensureRoles } from './bootstrap/roles';
import { publicUrlSourceMessage } from './lib/public-url';
import { applyIngredientRenames, applyRecipeStepEdits, backfillRecipeKeeping, seedRecipes } from './bootstrap/seed-recipes';
import { appLinksWarning } from './lib/boot-warnings';
import { ownedReaders } from './lib/owned';
import { ownedWriters } from './lib/mcp-write';
import { LIVE_TOOL_WRITERS, liveWriters } from './lib/mcp-live';
import { PAST_SET_TOOL_WRITERS, pastSetWriters } from './lib/mcp-past-sets';
import { FOOD_PROFILE_TOOL_WRITERS, foodProfileWriters } from './lib/mcp-food-profile';
import { GOAL_TOOL_WRITERS, goalWriters } from './lib/mcp-goal';
import { nokaruTools } from './mcp-tools';
import { needsLine, toolAreaOff, toolListed } from './lib/mcp-tool-areas';
import { ONE_CONNECTOR_WORDING, startingLevels } from './lib/mcp-areas';
import { cutOffGymGrant, gymCutoffPassed, migrateToOneConnector } from './lib/mcp-one-connector';
import { halveTwoDumbbellWeights } from './lib/dumbbell-halving';
import { assertEmailConfig } from './lib/email-config';
import { aiFakeOn, assertAiFakeAllowed, installAiFake } from './lib/ai-fake';
import { assertOffFakeAllowed, offFakeOn } from './lib/off-fake';
import { offContact } from './services/off';
import { accountDeleteMiddleware } from './middlewares/document/account-delete';
import { clientIdConflictMiddleware } from './middlewares/document/client-id-conflict';
import { installWebSessionGuard } from './auth/web-session-guard';
import { setsRevDefaultMiddleware } from './middlewares/document/sets-rev-default';
import { gymDefaultMiddleware } from './middlewares/document/gym-default';
import { noticeRulesMiddleware } from './middlewares/document/notice-rules';
import { liveKeyUniqueMiddleware } from './middlewares/document/live-key-unique';
import { savedMealCapMiddleware } from './middlewares/document/saved-meal-cap';
import { keptLiftRulesMiddleware, warmupTemplateRulesMiddleware } from './middlewares/document/lift-row-rules';
import { trainingPlanRulesMiddleware } from './middlewares/document/training-plan-rules';
import { pauseRulesMiddleware } from './middlewares/document/pause-rules';
import { myFoodsMiddleware } from './middlewares/document/my-foods';
import { mealPhotoCleanupMiddleware } from './middlewares/document/meal-photo-cleanup';
import { mcpChangeCleanupMiddleware } from './middlewares/document/mcp-change-cleanup';
import { savedMealUseMiddleware } from './middlewares/document/saved-meal-use';
import { ownerMiddleware } from './middlewares/document/owner';
import { activityCapMiddleware, userRecipeCapMiddleware, waterCapMiddleware } from './middlewares/document/water-cap';
import { effortFrom } from './services/estimator';
import { enforceProxyHops, type ProxyApp } from './lib/proxy';
import {
  DEFAULT_PHOTO_EFFORT,
  DEFAULT_PHOTO_MODEL,
  DEFAULT_TEXT_EFFORT,
  DEFAULT_TEXT_MODEL,
  createAnthropicEstimator,
  createAnthropicPhotoEstimator,
  createAnthropicRecipePhotoEstimator,
  createAnthropicPackagePhotoEstimator,
} from './services/estimator/anthropic';

export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    // Account-security emails (phase 4): editable templates of the email plugin
    // Production refuses to start without a real email provider (the config itself tolerates it,
    // so that `strapi build` needs no runtime variables)
    assertEmailConfig();
    // AI_FAKE (camera contract S3): refused at startup in production and on Strapi Cloud
    assertAiFakeAllowed();
    // Barcode lookup (foods-barcode.md §5): NOKARU_OFF_CONTACT, when set, must be one email address
    offContact();
    // OFF_FAKE (foods-barcode.md §5): refused at startup in production and on Strapi Cloud, like AI_FAKE
    assertOffFakeAllowed();
    if (offFakeOn()) strapi.log.warn('[barcode] OFF_FAKE is on: barcode lookups answer a fixed test set (local runs and device tests only).');
    // Outermost first: the conflict mapping wraps everything the create does
    strapi.documents.use(clientIdConflictMiddleware() as never);
    strapi.documents.use(ownerMiddleware(strapi) as never);
    strapi.documents.use(mealPhotoCleanupMiddleware(strapi) as never);
    // M7b: an entry deleted for good takes its Claude changes with it
    strapi.documents.use(mcpChangeCleanupMiddleware(strapi) as never);
    // "My usuals": a meal logged from a saved meal counts a use of it (the owner's own, live)
    strapi.documents.use(savedMealUseMiddleware(strapi) as never);
    strapi.documents.use(accountDeleteMiddleware(strapi) as never);
    strapi.documents.use(gymDefaultMiddleware(strapi) as never);
    // gym.md `setsRev`: a session from before the field answers 0, never null
    strapi.documents.use(setsRevDefaultMiddleware() as never);
    strapi.documents.use(noticeRulesMiddleware(strapi) as never);
    strapi.documents.use(liveKeyUniqueMiddleware(strapi) as never);
    strapi.documents.use(waterCapMiddleware(strapi) as never);
    strapi.documents.use(activityCapMiddleware(strapi) as never);
    strapi.documents.use(userRecipeCapMiddleware(strapi) as never);
    strapi.documents.use(savedMealCapMiddleware(strapi) as never);
    // gym.md "Kept lifts": one live row per lift, at most 20, under the owner's lock
    strapi.documents.use(keptLiftRulesMiddleware(strapi) as never);
    // warmup-templates.md §2: one live template per lift and the cap, under the owner's lock
    strapi.documents.use(warmupTemplateRulesMiddleware(strapi) as never);
    // training-plans.md §3: the cap, one active plan, tombstones inactive, the server's revision
    strapi.documents.use(trainingPlanRulesMiddleware(strapi) as never);
    // pauses.md §1: a pause's dates, overlap and caps, under the owner's lock
    strapi.documents.use(pauseRulesMiddleware(strapi) as never);
    // My foods: the 300 cap, and a meal item's food reference (own and live only) and its use count
    strapi.documents.use(myFoodsMiddleware(strapi) as never);
    // "You're in": once, when an account goes from Pending to Member, whoever approves it
    strapi.documents.use(approvedEmailMiddleware(strapi) as never);
    registerNokaruEmails(strapi);
  },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    // web-session.md §2: the engine's session lookup lets a web session through only on the web path
    installWebSessionGuard(strapi);
    // SEC-001: the X-Forwarded-For hop count holds whatever a deploy's config override did
    enforceProxyHops(strapi.server.app as unknown as ProxyApp, process.env.PROXY_MAX_IPS, strapi.log);
    // Which variable the public URL came from: the name only, never the value
    strapi.log.info(publicUrlSourceMessage(process.env));
    // The plugin's auth emails go out with Nokaru's templates (src/emails/senders). First, so the
    // ceiling below wraps it and still sees the plugin's own end-users.* keys
    routeAuthEmails(strapi);
    // SEC-053: the daily ceiling on auth emails, counted at the real send
    limitAuthSends(strapi);
    // The Claude connector's tools (the plugin's services exist by now)
    // SEC-064: the connector's rate limits count in the shared table, so every instance sees them
    setRateStore((scope, key, max, windowMs) => consumeRate(strapi, scope, key, max, windowMs));
    const registry = strapi.plugin('end-users-mcp').service('registry');
    registry.setReaders(ownedReaders(strapi));
    // M7b: a write tool gets only its own writer, bound to the grant; a live gym tool its own
    // command (mcp-live-gym.md §6)
    const owned = ownedWriters(strapi);
    const live = liveWriters(strapi);
    // mcp-past-sets.md: a finished session's set edits, each its own writer too
    const pastSets = pastSetWriters(strapi);
    // mcp-food-profile.md §4: Claude's one-question food-profile writes
    const foodProfile = foodProfileWriters(strapi);
    // mcp-set-goal.md §3: Claude's weight-goal switch
    const goal = goalWriters(strapi);
    const has = (map: object, tool: string) => Object.prototype.hasOwnProperty.call(map, tool);
    registry.setWriters((grant: never, tool: string) =>
      has(LIVE_TOOL_WRITERS, tool) ? live(grant, tool) : has(PAST_SET_TOOL_WRITERS, tool) ? pastSets(grant, tool) : has(FOOD_PROFILE_TOOL_WRITERS, tool) ? foodProfile(grant, tool) : has(GOAL_TOOL_WRITERS, tool) ? goal(grant, tool) : owned(grant, tool)
    );
    // mcp-one-connector.md §4: every tool is listed; a call to an area that's off is refused
    registry.setAreaCheck(toolAreaOff);
    registry.setListCheck(toolListed);
    // mcp-food-profile.md §2 (Security on #1067) and mcp-set-goal.md §2 (Security on #1090): with the
    // user's eating-disorder setting on, the food-profile and weight-goal areas are dropped from the
    // grant on every token check, before anything else sees it. So their tools act exactly as at none
    // (left out of the list, the one area-off answer), at a confirm too, and nothing says why. Read
    // every time, never cached
    const HIDDEN_WHILE_SAFE = ['food_profile', 'goal'];
    registry.setAreasFilter(async (userId: number, areas: Record<string, string> | null) => {
      if (!areas || !HIDDEN_WHILE_SAFE.some((a) => areas[a] && areas[a] !== 'none')) return areas;
      const row = (await strapi.db.query('plugin::end-users.profile').findOne({ where: { user: { id: userId } }, select: ['eatingDisorderSafe'] })) as { eatingDisorderSafe?: boolean } | null;
      if (row?.eatingDisorderSafe !== true) return areas;
      return Object.fromEntries(Object.entries(areas).filter(([a]) => !HIDDEN_WHILE_SAFE.includes(a)));
    });
    // §2: a plain connect with no choices, at the starting levels, logged as draft-G
    registry.setPlainConsent(() => ({ areas: startingLevels(), wording: ONE_CONNECTOR_WORDING, healthConnect: false }));
    // §1, §7: the gym connector takes no new grants, and its grants stop at the cutoff
    registry.closeAuthorize('gym');
    registry.setCutoff('gym', (now: Date) => gymCutoffPassed(strapi, now), (grant: { id: number; userId: number; clientId: string; areas: unknown }) => cutOffGymGrant(strapi, grant));
    // The separate sharing consent lives on the profile (plan D7)
    const profiles = () => strapi.plugin('end-users').service('profile');
    strapi.plugin('end-users-mcp').service('sharing').setProvider({
      isOn: async (documentId: string) => ((await profiles().findForUser(documentId, { fields: ['mcpSharing'] })) as { mcpSharing?: boolean } | null)?.mcpSharing === true,
      turnOn: async (documentId: string) => {
        await profiles().updateForUser(documentId, { data: { mcpSharing: true } });
      },
    });
    // mcp-one-connector.md §4: each description ends with what the tool needs, so Claude can name the toggle
    for (const tool of nokaruTools()) registry.registerTool({ ...tool, description: [tool.description, needsLine(tool.name)].filter(Boolean).join(' ') } as never);
    await ensureAuthSettings(strapi);
    await ensureRoles(strapi);
    // mcp-one-connector.md §7: once per database, main grants' gym is lowered (never raised)
    await migrateToOneConnector(strapi);
    // 1.9.1: once per database, past its cutoff, two-dumbbell sets logged as a total are halved. Boot
    // only: the cutoff has passed, so the first boot runs it and the marker makes every later one a
    // no-op (the hourly cron for a pre-cutoff boot is gone)
    await halveTwoDumbbellWeights(strapi);
    await seedRecipes(strapi);
    await applyIngredientRenames(strapi);
    await backfillRecipeKeeping(strapi);
    await applyRecipeStepEdits(strapi);
    // Local development only (NODE_ENV, SEED_DEV_ADMIN and a local database all required)
    await seedDevAdmin(strapi);

    const appLinks = appLinksWarning(process.env);
    if (appLinks) strapi.log.warn(appLinks);

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (aiFakeOn()) {
      // Local runs and e2e: canned answers, no model client at all
      installAiFake(strapi);
    } else if (apiKey) {
      strapi
        .service('api::estimator.estimator')
        .use(
          createAnthropicEstimator({
            apiKey,
            model: process.env.AI_MODEL_TEXT || DEFAULT_TEXT_MODEL,
            effort: process.env.AI_EFFORT_TEXT ? effortFrom(process.env.AI_EFFORT_TEXT) : DEFAULT_TEXT_EFFORT,
            onError: ({ name, status }) => strapi.log.warn(`[estimator] model call failed: ${name}${status ? ` (HTTP ${status})` : ''}`),
          })
        );
      strapi
        .service('api::estimator.estimator')
        .usePhoto(
          createAnthropicPhotoEstimator({
            apiKey,
            model: process.env.AI_MODEL_PHOTO || DEFAULT_PHOTO_MODEL,
            effort: process.env.AI_EFFORT_PHOTO ? effortFrom(process.env.AI_EFFORT_PHOTO) : DEFAULT_PHOTO_EFFORT,
            onError: ({ name, status }) => strapi.log.warn(`[estimator] photo call failed: ${name}${status ? ` (HTTP ${status})` : ''}`),
          })
        );
      strapi
        .service('api::estimator.estimator')
        .useRecipe(
          createAnthropicRecipePhotoEstimator({
            apiKey,
            model: process.env.AI_MODEL_PHOTO || DEFAULT_PHOTO_MODEL,
            effort: process.env.AI_EFFORT_PHOTO ? effortFrom(process.env.AI_EFFORT_PHOTO) : DEFAULT_PHOTO_EFFORT,
            onError: ({ name, status }) => strapi.log.warn(`[estimator] recipe photo call failed: ${name}${status ? ` (HTTP ${status})` : ''}`),
          })
        );
      strapi
        .service('api::estimator.estimator')
        .usePackage(
          createAnthropicPackagePhotoEstimator({
            apiKey,
            model: process.env.AI_MODEL_PHOTO || DEFAULT_PHOTO_MODEL,
            effort: process.env.AI_EFFORT_PHOTO ? effortFrom(process.env.AI_EFFORT_PHOTO) : DEFAULT_PHOTO_EFFORT,
            onError: ({ name, status }) => strapi.log.warn(`[estimator] package photo call failed: ${name}${status ? ` (HTTP ${status})` : ''}`),
          })
        );
    } else if (process.env.NODE_ENV !== 'test') {
      strapi.log.warn('[estimator] ANTHROPIC_API_KEY is not set: meal and photo estimates will fail (estimateStatus "failed").');
    }
  },
};
