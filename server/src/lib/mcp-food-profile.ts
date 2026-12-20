import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { FOOD_PROFILE_FIELDS, FOOD_PROFILE_FIELD_NAMES, type FoodProfile, type FoodProfileField } from '../shared/food-profile';
import { FOOD_QUESTIONS, choicesOf } from '../shared/food-profile-questions';
import { patchFoodProfile } from './food-profile';
import { allows, connectorOf, effectiveAreas } from './mcp-areas';
import { assertUnchanged, canonicalJson, claimConfirm, issueConfirm, type Claim } from './mcp-confirm';

/**
 * Claude's food-profile write (docs/contracts/mcp-food-profile.md §4, #984): one question per call.
 * A first answer (the stored value null) saves at once; an overwrite (a stored non-null value, `[]`
 * included, a clear too) needs the preview-then-confirm round. Each saved field is one change row,
 * with Undo. Nothing here logs or audits an answer.
 */

const CHANGE = 'api::mcp-change.mcp-change';
export const FOOD_PROFILE_CHANGE = 'food_profile' as const;
export const FOOD_PROFILE_TOOL_WRITERS = { update_food_profile: 'updateFoodProfile' } as const;
/** The change row's entry: the user's one profile, named, never a documentId the app could open. */
export const FOOD_PROFILE_ENTRY = 'food-profile';

/** A field value's fingerprint (§4: the token and Undo bind to it); null for no value. */
export const fieldFingerprint = (value: unknown): string => createHash('sha256').update(canonicalJson(value ?? null), 'utf8').digest('hex');

export type FoodProfileAnswer =
  | { status: 'saved'; say: string; question: string | null; answered: boolean }
  | { status: 'needs_confirmation'; say: string; question: string; confirmToken: string; expiresAt: string };

export interface FoodProfileWriters {
  updateFoodProfile(input: Record<string, unknown>): Promise<FoodProfileAnswer>;
}

const KEYS = new Set<string>(FOOD_PROFILE_FIELD_NAMES);
const askOf = (key: string) => FOOD_QUESTIONS.find((q) => q.key === key)?.ask ?? key;

/**
 * A value said back with the form's labels and without the user's own text (§4: `say` never
 * repeats it): "Mild", "2 picked", "your note", "your avoid list (3 items)".
 */
function spoken(key: FoodProfileField, value: unknown): string {
  if (value === null || value === undefined) return 'not answered';
  if (key === 'notes') return 'your note';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none of these';
    const n = value.length;
    if (key === 'avoid') return `your avoid list (${n} ${n === 1 ? 'item' : 'items'})`;
    if (key === 'proteins' || key === 'dairy') return `${n} ${n === 1 ? 'rating' : 'ratings'}`;
    return `${n} picked`;
  }
  return choicesOf(key).choices?.find((c) => c.value === value)?.label ?? String(value);
}

/**
 * The confirm token's entry for a question (§4 (b)): `food-profile:<key>` binds the question, and the
 * stamp is 48 bits of the field's value fingerprint as a millisecond count (mcp-confirm compares
 * stamps as numbers), so a changed field is `changed_since` at the confirm. #1077: a hex fingerprint
 * as the stamp wasn't a date and threw.
 */
export const confirmEntryOf = (key: string, value: unknown): { documentId: string; updatedAt: number } => ({
  documentId: `${FOOD_PROFILE_ENTRY}:${key}`,
  updatedAt: parseInt(fieldFingerprint(value).slice(0, 12), 16),
});

const notAllowed = () => new ToolError('Food preferences changes are off. Turn them on in Nokaru › Settings › Claude access.', 'not_allowed');

/** The writer factory: only `update_food_profile`, bound to the grant. */
export const foodProfileWriters =
  (strapi: Core.Strapi) =>
  (grant: AccessGrant, tool: string): Partial<FoodProfileWriters> => {
    if (tool !== 'update_food_profile') return {};
    const scope = { userId: grant.userId, grantId: grant.grantId, tool };
    return {
      async updateFoodProfile(input) {
        const areas = effectiveAreas(grant.areas, grant.includeHealthConnect, connectorOf(grant.connector));
        if (!allows(areas, 'food_profile', 'write')) throw notAllowed();
        const question = input.question === undefined ? undefined : String(input.question);
        const finished = input.finished === true;
        if (question === undefined && !finished) throw new ToolError('Send a question and its answer, or finished: true. Nothing was saved.');
        if (question !== undefined && !KEYS.has(question)) throw new ToolError('That isn’t one of the food questions. Nothing was saved.');
        if (question !== undefined && !('answer' in input)) throw new ToolError('Send the answer with the question (null to clear it). Nothing was saved.');
        const key = question as FoodProfileField | undefined;
        let answer: unknown = null;
        if (key) {
          const parsed = FOOD_PROFILE_FIELDS[key].safeParse(input.answer);
          // The message names the question, never the value
          if (!parsed.success) throw new ToolError(`That answer doesn’t fit the question “${askOf(key)}”. Use its choices (get_food_profile). Nothing was saved.`);
          answer = parsed.data;
        }
        // §4 (b): the token binds the question, the exact value and `finished`; never the clientId
        const hashed = { question: key ?? null, answer: key ? answer : null, finished };
        const token = typeof input.confirmToken === 'string' && input.confirmToken.length > 0 ? input.confirmToken : null;
        const claim: Claim | null = token ? await claimConfirm(strapi, scope, token, hashed) : null;

        let changed = false;
        // An overwrite needing the confirm round: the guard answers 'preview' and nothing is written
        let previewOf: { before: unknown } | null = null;
        {
          const outcome = await patchFoodProfile(strapi, grant.userId, { ...(key ? { [key]: answer } : {}), ...(finished ? { finished: true } : {}) } as never, new Date(), {
            guard: (held) => {
              if (!key) return;
              const before = held ? (held as Record<string, unknown>)[key] ?? null : null;
              changed = fieldFingerprint(before) !== fieldFingerprint(answer);
              // §4 (QA 3): the same value again saves nothing (and needs no confirm)
              if (!changed && !finished) return 'skip';
              if (changed && before !== null) {
                // §4 (a): an overwrite of a stored non-null value, `[]` included
                if (!claim) {
                  previewOf = { before };
                  return 'preview';
                }
                assertUnchanged(claim, confirmEntryOf(key, before));
              }
            },
            after: async (before) => {
              if (!key || !changed) return;
              // §4 (f): one change row per saved field; its snapshot is the value before
              await strapi.db.query(CHANGE).create({
                data: {
                  owner: grant.userId,
                  grantId: grant.grantId,
                  tool,
                  type: FOOD_PROFILE_CHANGE,
                  entryDocumentId: FOOD_PROFILE_ENTRY,
                  entryClientId: typeof input.clientId === 'string' ? input.clientId : null,
                  byClient: grant.clientHost || null,
                  snapshot: { question: key, before: before ? (before as Record<string, unknown>)[key] ?? null : null, written: fieldFingerprint(answer) },
                  entryUpdatedAt: new Date(),
                },
              });
            },
          });
          if (!outcome.ok) throw new ToolError('That answer doesn’t fit with the rest of the profile. Nothing was saved.');
        }
        const pending = previewOf as { before: unknown } | null;
        if (pending && key) {
          // Outside the profile's transaction: the token row is written on its own
          const issued = await issueConfirm(strapi, scope, hashed, confirmEntryOf(key, pending.before));
          return {
            status: 'needs_confirmation',
            question: key,
            say: `Change the answer to “${askOf(key)}” from ${spoken(key, pending.before)} to ${spoken(key, answer)}? Ask the user, then call again with the same question and answer and this confirmToken.`,
            ...issued,
          };
        }
        if (key && !changed) return { status: 'saved', say: finished ? 'No change to that answer. The questions are marked finished.' : 'No change: that’s already the answer.', question: key, answered: answer !== null };
        return {
          status: 'saved',
          say: key ? `Saved the answer to “${askOf(key)}” (${spoken(key, answer)}).${finished ? ' The questions are marked finished.' : ''}` : 'The questions are marked finished.',
          question: key ?? null,
          answered: key ? answer !== null : true,
        };
      },
    };
  };

/** The current value of each question on the user's profile (Undo's check). */
export const currentField = (profile: FoodProfile | null, key: string): unknown => (profile ? (profile as Record<string, unknown>)[key] ?? null : null);
