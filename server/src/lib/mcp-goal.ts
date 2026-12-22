import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { WeightKg } from '../shared/schemas';
import { CALORIE_FLOOR, computeTargets, type FormulaBasis } from '../shared/targets';
import { dailyWeighIns, emaTrend, isManualWeighIn } from '../shared/trend';
import { kgToLb } from '../shared/units';
import { allows, connectorOf, effectiveAreas } from './mcp-areas';
import { assertUnchanged, canonicalJson, claimConfirm, issueConfirm, type Claim } from './mcp-confirm';
import { acquireLocalLock, sharedLockInTransaction } from './owner-lock';
import { goalWrite } from './profile';

/**
 * Claude's weight-goal switch (docs/contracts/mcp-set-goal.md, #1047): lose or keep steady, and the
 * goal weight in lose mode, on the app's rules, always confirmed with the calorie change stated, one
 * change row with Undo. Nothing here logs or audits a value.
 */

const CHANGE = 'api::mcp-change.mcp-change';
const WEIGHT = 'api::weight-entry.weight-entry';
export const GOAL_CHANGE = 'goal' as const;
export const GOAL_TOOL_WRITERS = { set_goal: 'setGoal' } as const;
/** The user's goal writes (set_goal and its Undo); the app's PATCH doesn't take it, so Undo is a compare-and-set. */
export const goalLock = (userId: number) => `mcp-write:goal:${userId}`;
/** §3: the floor for a lose goal weight, on the connector only (Security on #1090). */
export const GOAL_BMI_FLOOR = 18.5;
/** The trend needs this many days with a weigh-in (shared/trend.ts seeds from 3). */
const TREND_POINTS = 3;
/** How far back the centre's weigh-ins are read. */
const TREND_DAYS = 120;

/** The five fields a goal change touches (§4): the snapshot, the stamp and Undo read them. */
export const GOAL_FIELDS = ['goal', 'goalWeightKg', 'maintainWeightKg', 'maintainSince', 'calorieTarget'] as const;
export type GoalFields = { goal: 'lose' | 'maintain'; goalWeightKg: number | null; maintainWeightKg: number | null; maintainSince: string | null; calorieTarget: number | null };

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const day = (v: unknown): string | null => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' && v ? v.slice(0, 10) : null);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** The five as stored (a decimal column can read back as a string). */
export const goalFieldsOf = (row: Record<string, unknown> | null | undefined): GoalFields => ({
  goal: row?.goal === 'maintain' ? 'maintain' : 'lose',
  goalWeightKg: num(row?.goalWeightKg),
  maintainWeightKg: num(row?.maintainWeightKg),
  maintainSince: day(row?.maintainSince),
  calorieTarget: num(row?.calorieTarget),
});
export const goalFingerprint = (fields: GoalFields): string => createHash('sha256').update(canonicalJson(fields), 'utf8').digest('hex');
/** The confirm token's entry (§3): the user's goal, its stamp 48 bits of the five's fingerprint as milliseconds. */
const confirmEntryOf = (documentId: string, fields: GoalFields) => ({ documentId: `goal:${documentId}`.slice(0, 64), updatedAt: parseInt(goalFingerprint(fields).slice(0, 12), 16) });

/** The calorie target in effect, as the app and get_targets compute it (the manual one, or computed, floored). */
export function effectiveCalories(profile: Record<string, unknown>, fields: GoalFields): number {
  const basis = (profile.formulaBasis as FormulaBasis) ?? 'average';
  const computed = computeTargets({
    formulaBasis: basis,
    birthDate: profile.birthDate as string,
    heightCm: Number(profile.heightCm),
    weightKg: Number(profile.startWeightKg),
    activityLevel: profile.activityLevel as never,
    goalWeightKg: Number(fields.goalWeightKg),
    targetsVersion: profile.targetsVersion === 2 ? 2 : 1,
    goal: fields.goal,
  });
  const floor = basis === 'male' ? CALORIE_FLOOR.male : basis === 'female' ? CALORIE_FLOOR.female : CALORIE_FLOOR.average;
  return Math.max(fields.calorieTarget ?? computed.calories, floor);
}

export type GoalAnswer = {
  status: 'saved' | 'needs_confirmation';
  say: string;
  goal: 'lose' | 'maintain';
  goalWeightKg: number;
  calorieTarget: number;
  confirmToken?: string;
  expiresAt?: string;
};
export interface GoalWriters {
  setGoal(input: Record<string, unknown>): Promise<GoalAnswer>;
}

const PROFILE_SELECT = ['documentId', 'updatedAt', ...GOAL_FIELDS, 'heightCm', 'birthDate', 'formulaBasis', 'activityLevel', 'startWeightKg', 'targetsVersion', 'timezone', 'units'];
const notAllowed = () => new ToolError('Weight goal changes are off. Turn them on in Nokaru › Settings › Claude access.', 'not_allowed');
const FLOOR_SAY = 'That goal weight is outside what Claude can set. Change it in the app if you need to. Nothing was changed.';
const kcal = (n: number) => n.toLocaleString('en-US');

/** The user's weight now, for the steady centre (§3): the trend, else the latest weigh-in, else null. */
async function currentWeightKg(strapi: Core.Strapi, userId: number, now: Date): Promise<number | null> {
  const since = new Date(now.getTime() - TREND_DAYS * 86_400_000).toISOString().slice(0, 10);
  const rows = (await strapi.db.query(WEIGHT).findMany({
    where: { owner: { id: userId }, deletedAt: null, localDate: { $gte: since } },
    select: ['localDate', 'measuredAt', 'weightKg', 'source'],
    orderBy: [{ measuredAt: 'asc' }],
    limit: 2000,
  })) as Array<{ localDate: string; measuredAt: string | Date | null; weightKg: unknown; source: string | null }>;
  const points = rows
    .map((r) => ({ localDate: String(r.localDate).slice(0, 10), weightKg: Number(r.weightKg), measuredAt: r.measuredAt instanceof Date ? r.measuredAt.toISOString() : (r.measuredAt ?? undefined), manual: isManualWeighIn(r.source) }))
    .filter((p) => Number.isFinite(p.weightKg));
  const days = dailyWeighIns(points);
  if (days.length === 0) return null;
  if (days.length < TREND_POINTS) return round1(days[days.length - 1].weightKg);
  const trend = emaTrend(points);
  return round1(trend[trend.length - 1].trendKg);
}

type Plan = { ok: true; next: GoalFields } | { ok: false; say: string };

/** The fields after the change (§3), or the refusal: the app's rules, the manual-target rule and the floor. */
function planOf(stored: GoalFields, profile: Record<string, unknown>, goal: 'lose' | 'maintain', sentWeight: number | null, centre: number | null, now: Date): Plan {
  let sent: Record<string, unknown>;
  if (goal === 'maintain') {
    if (centre === null) return { ok: false, say: 'Log a weigh-in first, then try again. Nothing was changed.' };
    sent = { goal: 'maintain', maintainWeightKg: centre };
  } else {
    // Left out: back from maintain, the centre (the app's restart rule); already losing, the goal weight as it is
    const weight = sentWeight ?? (stored.goal === 'maintain' ? (stored.maintainWeightKg ?? stored.goalWeightKg) : stored.goalWeightKg);
    const height = num(profile.heightCm);
    // Security's floor: no height, or a BMI below 18.5, is refused with one neutral sentence
    if (weight === null || height === null || height <= 0 || weight / (height / 100) ** 2 < GOAL_BMI_FLOOR) return { ok: false, say: FLOOR_SAY };
    sent = { goal: 'lose', goalWeightKg: weight };
  }
  const write = goalWrite({ goal: stored.goal, maintainWeightKg: stored.maintainWeightKg, timezone: profile.timezone }, sent, now);
  if (!write.ok) return { ok: false, say: 'Log a weigh-in first, then try again. Nothing was changed.' };
  const merged = { ...stored, ...sent, ...write.data } as Record<string, unknown>;
  const next: GoalFields = goalFieldsOf(merged);
  // The app's manual-target rule: a manual target becomes the new mode's target; auto stays auto
  if (stored.calorieTarget !== null) next.calorieTarget = effectiveCalories(profile, { ...next, calorieTarget: null });
  return { ok: true, next };
}

function sayOf(profile: Record<string, unknown>, before: GoalFields, after: GoalFields): string {
  const weight = (kg: number) => (profile.units === 'metric' ? `${round1(kg)} kg` : `${round1(kg)} kg (${round1(kgToLb(kg))} lb)`);
  const from = effectiveCalories(profile, before);
  const to = effectiveCalories(profile, after);
  const calories = from === to ? `Your daily calorie target stays ${kcal(to)}.` : `Your daily calorie target goes from ${kcal(from)} to ${kcal(to)}.`;
  const change =
    after.goal === 'maintain'
      ? `Switch to keeping your weight steady at ${weight(after.maintainWeightKg as number)}?`
      : before.goal === 'maintain'
        ? `Switch to losing weight, with a goal weight of ${weight(after.goalWeightKg as number)}?`
        : `Change your goal weight from ${weight(before.goalWeightKg as number)} to ${weight(after.goalWeightKg as number)}?`;
  return `${change} ${calories} Ask the user, then call again with the same goal and this confirmToken.`;
}

/** The writer factory: only `set_goal`, bound to the grant. */
export const goalWriters =
  (strapi: Core.Strapi) =>
  (grant: AccessGrant, tool: string): Partial<GoalWriters> => {
    if (tool !== 'set_goal') return {};
    const scope = { userId: grant.userId, grantId: grant.grantId, tool };
    const profiles = () => strapi.plugin('end-users').service('profile');
    return {
      async setGoal(input) {
        const areas = effectiveAreas(grant.areas, grant.includeHealthConnect, connectorOf(grant.connector));
        if (!allows(areas, 'goal', 'write')) throw notAllowed();
        const goal = input.goal === 'maintain' ? 'maintain' : input.goal === 'lose' ? 'lose' : null;
        if (!goal) throw new ToolError('Send goal: lose or maintain. Nothing was changed.');
        let sentWeight: number | null = null;
        if (input.goalWeightKg !== undefined && input.goalWeightKg !== null) {
          if (goal === 'maintain') throw new ToolError('A goal weight goes only with goal: lose. Keeping steady uses the current weight. Nothing was changed.');
          const parsed = WeightKg.safeParse(input.goalWeightKg);
          if (!parsed.success) throw new ToolError('The goal weight must be in kg, between 20 and 400. Nothing was changed.');
          sentWeight = parsed.data;
        }
        // The token binds the exact arguments (never the clientId)
        const hashed = { goal, goalWeightKg: sentWeight };
        const token = typeof input.confirmToken === 'string' && input.confirmToken.length > 0 ? input.confirmToken : null;
        const claim: Claim | null = token ? await claimConfirm(strapi, scope, token, hashed) : null;
        const now = new Date();
        const centre = goal === 'maintain' ? await currentWeightKg(strapi, grant.userId, now) : null;

        const release = await acquireLocalLock(goalLock(grant.userId));
        let outcome: { kind: 'preview' | 'same' | 'saved'; profile: Record<string, unknown>; before: GoalFields; after: GoalFields };
        try {
          outcome = await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
            await sharedLockInTransaction(strapi, trx, goalLock(grant.userId));
            onCommit(release);
            onRollback(release);
            const profile = (await profiles().findForUser(grant.userDocumentId, { fields: PROFILE_SELECT })) as Record<string, unknown> | null;
            if (!profile?.documentId || !profile.timezone) throw new ToolError('This account has not finished setting up Nokaru yet. Finish setup in the app first.');
            const before = goalFieldsOf(profile);
            // §3, at the confirm: changed_since first, then the floor and the bounds again
            if (claim) assertUnchanged(claim, confirmEntryOf(String(profile.documentId), before));
            const plan = planOf(before, profile, goal, sentWeight, centre, now);
            if (!plan.ok) throw new ToolError(plan.say);
            const after = plan.next;
            if (goalFingerprint(after) === goalFingerprint(before)) return { kind: 'same' as const, profile, before, after };
            // Always confirmed (§3): without a token, nothing is written
            if (!claim) return { kind: 'preview' as const, profile, before, after };
            const row = (await profiles().updateForUser(grant.userDocumentId, { data: { ...after }, fields: ['documentId', 'updatedAt'] })) as { documentId: string; updatedAt: string | Date };
            await strapi.db.query(CHANGE).create({
              data: {
                owner: grant.userId,
                grantId: grant.grantId,
                tool,
                type: GOAL_CHANGE,
                entryDocumentId: row.documentId,
                entryClientId: typeof input.clientId === 'string' ? input.clientId : null,
                byClient: grant.clientHost || null,
                snapshot: { before, written: goalFingerprint(after) },
                entryUpdatedAt: row.updatedAt,
              },
            });
            return { kind: 'saved' as const, profile, before, after };
          });
        } catch (error) {
          release();
          throw error;
        }
        const { profile, before, after } = outcome;
        const answer = { goal: after.goal, goalWeightKg: after.goalWeightKg as number, calorieTarget: effectiveCalories(profile, after) };
        if (outcome.kind === 'same') return { status: 'saved', say: 'No change: that’s already the goal.', ...answer };
        if (outcome.kind === 'preview') {
          // Outside the profile's transaction: the token row is written on its own
          const issued = await issueConfirm(strapi, scope, hashed, confirmEntryOf(String(profile.documentId), before));
          return { status: 'needs_confirmation', say: sayOf(profile, before, after), ...answer, ...issued };
        }
        const said = after.goal === 'maintain' ? 'Your goal is now keeping your weight steady.' : before.goal === 'maintain' ? 'Your goal is now losing weight.' : 'Your goal weight is changed.';
        return { status: 'saved', say: `${said} The user can see and undo it in the app.`, ...answer };
      },
    };
  };
