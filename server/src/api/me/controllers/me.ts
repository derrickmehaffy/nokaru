import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { createAttemptLimiter } from '../../../lib/attempt-limiter';
import { createSharedLimiter } from '../../../lib/shared-attempts';
import { acquireLocalLock, sharedLockInTransaction } from '../../../lib/owner-lock';
import { withRecipeListLock } from '../../../lib/mcp-recipe-lists';
import { PROFILE_FIELDS, PROFILE_READ_FIELDS, goalWrite, mergePreferences, stepsChangeOf, toProfile } from '../../../lib/profile';
import { ProfileInput, ProfilePatchInput, formulaBasisOfInput, type MeResponse } from '../../../shared/schemas';
import { CALORIE_FLOOR } from '../../../shared/targets';

type Ctx = {
  state: { user?: { documentId: string; name?: string | null; email: string; roles?: Array<{ name: string }> } };
  request: { body?: unknown };
  body: unknown;
  status?: number;
};

/** The end-users engine methods self-deletion uses (Better Auth's verifier and session revoke). */
type Engine = { verifyPassword(hash: string, plain: string): Promise<boolean>; revokeSessions(userId: string): Promise<void> };

/** At most 5 wrong passwords per account per 15 minutes on `DELETE /api/me` (then 429). */
export const deleteAttempts = createSharedLimiter({ scope: 'delete-account', max: 5, windowMs: 15 * 60 * 1000 }, createAttemptLimiter({ max: 5, windowMs: 15 * 60 * 1000 }));

/** One message for every refusal of the password, whatever the reason. */
const NOT_VERIFIED = 'Your password could not be verified';

const signedIn = (ctx: Ctx) => {
  const user = ctx.state.user;
  if (!user?.documentId) throw new errors.UnauthorizedError();
  return user;
};

/** Profile keys only the server writes (profile.md `pushupRungBy`): dropped from an app write, never refused. */
const SERVER_OWNED = ['pushupRungBy'];
const withoutServerOwned = (input: unknown): unknown =>
  input && typeof input === 'object' && !Array.isArray(input) ? Object.fromEntries(Object.entries(input).filter(([k]) => !SERVER_OWNED.includes(k))) : input;

const roleOf = (roles: Array<{ name: string }> = []): MeResponse['role'] =>
  roles.some((r) => r.name === 'Member') ? 'Member' : 'Pending';

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const profiles = () => strapi.plugin('end-users').service('profile');

  return {
    /** GET /api/me: who is signed in, their app role, and their profile once set up. */
    async find(ctx: Ctx) {
      const user = signedIn(ctx);
      const roles = await strapi.plugin('end-users').service('role').getForUser(user.documentId);
      const row = await profiles().findForUser(user.documentId, { fields: PROFILE_READ_FIELDS });
      const body: MeResponse = {
        user: { documentId: user.documentId, name: user.name ?? '', email: user.email },
        role: roleOf(roles),
        profile: toProfile(row),
      };
      ctx.body = body;
    },

    /**
     * DELETE /api/me (any signed-in user, Pending included): deletes the caller's account after a
     * fresh password check, `{ password }` in the body (or in `{ data }`).
     * - The password is checked by the end-users engine (Better Auth's own verifier) against the
     *   user's credential account; we never compare hashes ourselves. Every refusal is the same 403.
     * - 5 wrong passwords per account per 15 minutes, then 429.
     * - Every session is revoked first, then the user is deleted through the plugin's user service:
     *   the SEC-016 cascade deletes everything they own in the same transaction (their AI usage rows
     *   are kept, anonymised), and the plugin deletes the profile and sign-in rows.
     * - 204. A retry with the same token is 401: the session is gone.
     */
    async deleteAccount(ctx: Ctx) {
      const user = signedIn(ctx);
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const body = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : raw;
      const password = body?.password;
      if (typeof password !== 'string' || password.length === 0 || password.length > 256) {
        throw new errors.ValidationError('The current password is required', {
          issues: [{ path: ['password'], message: 'Required', code: 'custom' }],
        });
      }
      // Counted before the check runs (an atomic check-and-count, shared by every instance: SEC-064),
      // forgiven on success: concurrent wrong passwords can't all pass while the first is verified
      if (!(await deleteAttempts.consume(user.documentId))) {
        throw createError(429, 'Too many attempts: try again later', { details: { code: 'too_many_attempts' } });
      }

      const engine = strapi.plugin('end-users').service('engine').get() as Engine;
      const credential = (await strapi.db.query('plugin::end-users.account').findOne({
        where: { userId: user.documentId, providerId: 'credential' },
        select: ['password'],
      })) as { password: string | null } | null;
      const ok = !!credential?.password && (await engine.verifyPassword(credential.password, password));
      if (!ok) throw createError(403, NOT_VERIFIED, { details: { code: 'password_not_verified' } });
      await deleteAttempts.reset(user.documentId);

      await engine.revokeSessions(user.documentId);
      await strapi.plugin('end-users').service('user').delete(user.documentId);
      strapi.log.info('[account] an end user deleted their account');
      ctx.status = 204;
      ctx.body = null;
    },

    /**
     * PATCH /api/me/profile (Member): only the fields sent, as is or in `{ data }`; the others keep
     * their stored values (docs/contracts/profile.md). The profile must be set up (PUT) first.
     */
    async patchProfile(ctx: Ctx) {
      const user = signedIn(ctx);
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const input = raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw;

      // pushupRungBy (profile.md) is server-owned: a PATCH that sends it has it ignored, not refused,
      // as a PUT drops it; the rest of the patch applies
      const parsed = ProfilePatchInput.safeParse(withoutServerOwned(input ?? {}));
      if (!parsed.success) {
        throw new errors.ValidationError('Invalid profile', {
          issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })),
        });
      }

      const current = toProfile(await profiles().findForUser(user.documentId, { fields: PROFILE_READ_FIELDS }));
      if (!current) {
        throw createError(409, 'Set up the profile first (PUT /api/me/profile)', { details: { code: 'profile_not_set_up' } });
      }

      const patch = parsed.data as Record<string, unknown>;
      // The floor, against the merged profile: a basis change can make the stored target too low
      const basis = (patch.formulaBasis ?? current.formulaBasis) as keyof typeof CALORIE_FLOOR;
      const target = 'calorieTarget' in patch ? (patch.calorieTarget as number | null) : current.calorieTarget;
      if (target !== null && target !== undefined && target < CALORIE_FLOOR[basis]) {
        throw new errors.ValidationError('Invalid profile', {
          issues: [{ path: ['calorieTarget'], message: `Calorie target must be at least ${CALORIE_FLOOR[basis]}`, code: 'custom' }],
        });
      }

      if (Object.keys(patch).length === 0) {
        ctx.body = current;
        return;
      }
      const data: Record<string, unknown> = Object.fromEntries(PROFILE_FIELDS.filter((f) => f in patch).map((f) => [f, patch[f] ?? null]));
      if ('favoriteRecipes' in patch) data.favoriteRecipes = patch.favoriteRecipes ?? [];
      if ('hiddenRecipes' in patch) data.hiddenRecipes = [...new Set((patch.hiddenRecipes as string[] | null | undefined) ?? [])];
      Object.assign(data, stepsChangeOf(current, patch));
      // maintenance.md §1: the goal's rules, against the stored profile
      const goal = goalWrite(current as Record<string, unknown>, patch);
      if (!goal.ok) throw new errors.ValidationError('Invalid profile', { code: goal.code, issues: [{ path: ['maintainWeightKg'], message: 'Keeping steady needs a weight to keep', code: 'custom' }] });
      Object.assign(data, goal.data);
      // The app's write of the rung is now the latest: Claude's marker goes
      if ('pushupRung' in patch) data.pushupRungBy = null;
      // #960: a PATCH of either recipe list takes the lists' lock, as Claude's changes and their undo do
      const lists = 'favoriteRecipes' in patch || 'hiddenRecipes' in patch;
      const listLocked = <T>(work: () => Promise<T>): Promise<T> => (lists ? withRecipeListLock(strapi, user.documentId, work) : work());
      if (!('preferences' in patch)) {
        const row = (await listLocked(() => profiles().updateForUser(user.documentId, { data, fields: PROFILE_READ_FIELDS }))) as Parameters<typeof toProfile>[0];
        ctx.body = toProfile(row, { complete: true });
        return;
      }
      // preferences.md §2: merged by key under the owner's lock, read and written in one transaction,
      // so two devices' PATCHes to different keys at the same moment both land. The answer is the
      // merged object, which the app adopts
      delete data.preferences;
      const key = `profile-preferences:${user.documentId}`;
      const release = await acquireLocalLock(key);
      try {
        ctx.body = await listLocked(() => strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
          await sharedLockInTransaction(strapi, trx, key);
          onCommit(release);
          onRollback(release);
          const stored = (await profiles().findForUser(user.documentId, { fields: ['preferences', 'preferencesUpdatedAt'] })) as { preferences?: unknown; preferencesUpdatedAt?: unknown } | null;
          Object.assign(data, mergePreferences(stored?.preferences, stored?.preferencesUpdatedAt, patch.preferences as Record<string, unknown>));
          const row = await profiles().updateForUser(user.documentId, { data, fields: PROFILE_READ_FIELDS });
          return toProfile(row, { complete: true });
        }));
      } catch (error) {
        release();
        throw error;
      }
    },

    /** PUT /api/me/profile (Member): the whole ProfileInput, as is or in `{ data }`. */
    async updateProfile(ctx: Ctx) {
      const user = signedIn(ctx);
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const input = raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw;

      const parsed = ProfileInput.safeParse(input);
      if (!parsed.success) {
        throw new errors.ValidationError('Invalid profile', {
          issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })),
        });
      }

      // `sex` is the deprecated name of formulaBasis (one release); formulaBasis wins
      const write = { ...parsed.data, formulaBasis: formulaBasisOfInput(parsed.data) };
      const data = Object.fromEntries(PROFILE_FIELDS.map((f) => [f, (write as Record<string, unknown>)[f] ?? null]));
      data.favoriteRecipes = parsed.data.favoriteRecipes ?? [];
      // Medication mode (S-CI3) is safety-relevant: an app that doesn't send it (an older release)
      // leaves it as it is, rather than turning it off
      // The water goal: an app that doesn't send it (1.3.0 and older) leaves it as it is
      // targetsVersion (targets-v2.md): only a write that carries it changes it, so an older app's
      // PUT never puts the user back on version 1; null clears it
      // stepRampCap (profile.md): the same, so an older app's PUT keeps the user's ceiling
      // eatingDisorderSafe (profile.md): the same; an older app's PUT never turns it off
      // pushupRung (profile.md): the same, so an older app's PUT keeps the rung; a PUT that sends it
      // (null included) is the app's write, so Claude's marker goes
      // goal and maintainWeightKg (maintenance.md §1): the same, so an older app's PUT keeps them
      for (const f of ['medicationMode', 'medicationStartDate', 'waterGoalMl', 'targetsVersion', 'stepRampCap', 'eatingDisorderSafe', 'pushupRung', 'goal', 'maintainWeightKg'] as const) {
        if (!(f in (parsed.data as Record<string, unknown>))) delete data[f];
      }
      if ('pushupRung' in data) data.pushupRungBy = null;
      // "Not for me" (REC-04): an app that doesn't send it (an older release) never wipes the list
      if (Array.isArray(parsed.data.hiddenRecipes)) data.hiddenRecipes = [...new Set(parsed.data.hiddenRecipes)];
      else delete data.hiddenRecipes;
      // preferences.md §2: a PUT that leaves `preferences` out keeps it (no client sends it in a PUT);
      // one that sends it replaces the object, each of its keys stamped now
      if (parsed.data.preferences !== undefined) {
        const now = new Date().toISOString();
        data.preferences = parsed.data.preferences;
        data.preferencesUpdatedAt = Object.fromEntries(Object.keys(parsed.data.preferences).map((k) => [k, now]));
      }
      // The week of a change to an existing steps target (two devices, one automatic change)
      const stored = (await profiles().findForUser(user.documentId, { fields: ['stepsTarget', 'timezone', 'goal', 'maintainWeightKg'] })) as {
        stepsTarget?: number | null;
        timezone?: string | null;
        goal?: string | null;
        maintainWeightKg?: number | string | null;
      } | null;
      Object.assign(data, stepsChangeOf(stored, { stepsTarget: parsed.data.stepsTarget ?? null, timezone: parsed.data.timezone }));
      // maintenance.md §1: the goal's rules, on the fields this PUT sends (left out keeps them)
      const sentGoal = Object.fromEntries((['goal', 'maintainWeightKg', 'timezone'] as const).filter((f) => f in (parsed.data as Record<string, unknown>)).map((f) => [f, (parsed.data as Record<string, unknown>)[f] ?? null]));
      const goal = goalWrite(stored, sentGoal);
      if (!goal.ok) throw new errors.ValidationError('Invalid profile', { code: goal.code, issues: [{ path: ['maintainWeightKg'], message: 'Keeping steady needs a weight to keep', code: 'custom' }] });
      Object.assign(data, goal.data);

      // #960: a PUT writes the favourites (and "Not for me" when sent), so it takes the lists' lock,
      // as Claude's one-recipe changes and their undo do
      const row = (await withRecipeListLock(strapi, user.documentId, () => profiles().updateForUser(user.documentId, { data, fields: PROFILE_READ_FIELDS }))) as Parameters<typeof toProfile>[0];
      ctx.body = toProfile(row, { complete: true });
    },
  };
};
