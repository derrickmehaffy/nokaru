import { z } from 'zod';

import { MAX_ITEMS, MealItem } from '../../shared/schemas';
import { SYSTEM_PROMPT, decodeUserText, userPrompt } from './prompt';
import { isRemoved, limitAmountGuesses } from '../../lib/item-merge';

/**
 * What the model is asked to return (structured output). Bounds are checked after parsing with the
 * shared MealItem schema instead of in here, so the JSON schema sent to the API stays simple.
 */
export const ModelEstimate = z.object({
  items: z.array(
    z.object({
      name: z.string(),
      portion: z.string(),
      calories: z.number(),
      proteinG: z.number(),
      /** portion-questions.md §1: the amount was guessed. Only `true` is ever kept (keepOnlyTrue). */
      amountGuess: z.boolean().optional(),
    })
  ),
  confidence: z.enum(['high', 'medium', 'low']),
  notes: z.string(),
});
export type ModelEstimate = z.infer<typeof ModelEstimate>;

/** The request the estimator sends; `output_config.format` is built from ModelEstimate. */
export interface ParseParams {
  model: string;
  max_tokens: number;
  system: string;
  messages: Array<{ role: 'user'; content: string }>;
  output_config: { effort: Effort; format: unknown };
}

/** The part of the Anthropic client the estimator uses: `messages.parse`. Tests pass a fake. */
export interface AnthropicLike {
  messages: {
    parse(params: ParseParams): Promise<{
      stop_reason: string | null;
      parsed_output: ModelEstimate | null;
      usage: {
        input_tokens: number;
        output_tokens: number;
        /** One entry per attempt (the served one and any that declined), each with its own tokens */
        iterations?: Array<{ type: string; model?: string | null; input_tokens?: number; output_tokens?: number }> | null;
      };
      /** The model that served the answer (a fallback model, when one ran) */
      model?: string;
    }>;
  };
}

export interface EstimateInput {
  description: string;
  servings: number;
  restaurantPortion: boolean;
  /** The user's correction (meal-finetune.md §C), stored on the entry. */
  correction?: string;
  /**
   * The entry's current items, for a re-estimate. Rows with `fixed` set go to the model as fixed
   * data and come back exactly as they were, first in the answer.
   */
  items?: MealItem[];
  /**
   * Foods the user removed from the entry (meal-finetune.md §C addendum): the model is told to leave
   * them out, and a row it returns with one of these names anyway is dropped.
   */
  removed?: string[];
}

export interface EstimateResult {
  status: 'done' | 'low' | 'failed';
  items: MealItem[];
  notes?: string;
  error?: 'model' | 'model_output_invalid';
  /**
   * Tokens over every attempt. `attempts` are the API's `usage.iterations` (each priced at its own
   * model: null means the requested one); `fallback`: a server-side fallback ran, `servedBy` answered.
   */
  usage?: {
    inputTokens: number;
    outputTokens: number;
    attempts?: Array<{ model: string | null; inputTokens: number; outputTokens: number }>;
    servedBy?: string;
    fallback?: boolean;
  };
}

export interface Estimator {
  /** The model it calls (what the ledger records and prices) */
  readonly model?: string;
  estimate(input: EstimateInput): Promise<EstimateResult>;
}

export const MAX_TOKENS = 8_000;

export type Effort = 'low' | 'medium' | 'high';

/** AI_EFFORT_TEXT, or `low`. */
export const effortFrom = (value: string | undefined): Effort =>
  value === 'medium' || value === 'high' ? value : 'low';

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Hard caps on what the model may return, checked before anything is stored. Output that breaks
 * one is not trimmed or partly kept: the estimate fails (`model_output_invalid`), so an injected
 * "1e12 kcal" can never reach a database column.
 */
export const OUTPUT_CAPS = { items: MAX_ITEMS, itemKcal: 5000, itemProteinG: 500, nameChars: 200, portionChars: 200, notesChars: 2000 };

/** The tokens a response used, over every attempt (`usage.iterations`) when the API lists them. */
export const usageOf = (response: {
  model?: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    iterations?: Array<{ type: string; model?: string | null; input_tokens?: number; output_tokens?: number }> | null;
  };
}): NonNullable<EstimateResult['usage']> => {
  const iterations = (response.usage.iterations ?? []).filter((e) => typeof e.input_tokens === 'number');
  const fallback = iterations.some((e) => e.type === 'fallback_message');
  // The top-level usage is the served attempt only; the iterations are every attempt
  const attempts = iterations.map((e) => ({ model: e.model ?? null, inputTokens: e.input_tokens ?? 0, outputTokens: e.output_tokens ?? 0 }));
  return attempts.length
    ? {
        inputTokens: attempts.reduce((s, a) => s + a.inputTokens, 0),
        outputTokens: attempts.reduce((s, a) => s + a.outputTokens, 0),
        attempts,
        ...(fallback ? { fallback: true, servedBy: response.model } : {}),
      }
    : { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
};

/** The class and HTTP status of a failed call: all `onError` is ever told (never the request or the key). */
export const errorInfo = (error: unknown): { name: string; status?: number } => {
  const e = error as { name?: string; constructor?: { name?: string }; status?: number };
  return { name: e?.constructor?.name ?? e?.name ?? 'Error', status: typeof e?.status === 'number' ? e.status : undefined };
};

/**
 * Statuses with which the API refuses a request before any model runs (bad request, bad key, no
 * permission, unknown model), so nothing is billed. Any other failure (429, 5xx, a timeout) may or
 * may not have been billed, and keeps the ledger's conservative reservation.
 */
const NOT_BILLED_STATUSES = new Set([400, 401, 403, 404]);

/** Zero usage for a call the API refused before running the model; undefined when billing is unknown. */
export const unbilledUsage = (info: { status?: number }): { inputTokens: 0; outputTokens: 0 } | undefined =>
  info.status !== undefined && NOT_BILLED_STATUSES.has(info.status) ? { inputTokens: 0, outputTokens: 0 } : undefined;

/** Whether model items meet {@link OUTPUT_CAPS}. */
export const itemsWithinCaps = (items: ModelEstimate['items']): boolean =>
  items.length <= OUTPUT_CAPS.items &&
  items.every(
    (i) =>
      i.name.trim().length >= 1 &&
      i.name.length <= OUTPUT_CAPS.nameChars &&
      i.portion.length <= OUTPUT_CAPS.portionChars &&
      Number.isFinite(i.calories) &&
      i.calories >= 0 &&
      i.calories <= OUTPUT_CAPS.itemKcal &&
      Number.isFinite(i.proteinG) &&
      i.proteinG >= 0 &&
      i.proteinG <= OUTPUT_CAPS.itemProteinG
  );

const withinCaps = (output: ModelEstimate): boolean => output.notes.length <= OUTPUT_CAPS.notesChars && itemsWithinCaps(output.items);

/**
 * The model's `amountGuess` is untrusted (portion-questions.md §1): before the output is parsed,
 * any value other than the literal `true` is dropped from its items, so a stray `"true"` or `1`
 * loses the flag instead of failing the whole estimate. Anything that isn't an object is left alone
 * for the parse to refuse.
 */
export const keepOnlyTrue = <O>(output: O): O => {
  const items = (output as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return output;
  return {
    ...output,
    items: items.map((item) => {
      if (!item || typeof item !== 'object' || !('amountGuess' in item) || (item as { amountGuess?: unknown }).amountGuess === true) return item;
      const { amountGuess: _dropped, ...rest } = item as Record<string, unknown>;
      return rest;
    }),
  };
};

/** Scales a model item by servings and checks it against the shared MealItem schema. */
const toItem = (item: ModelEstimate['items'][number], servings: number): MealItem | null => {
  const parsed = MealItem.safeParse({
    name: decodeUserText(item.name).trim(),
    portion: servings === 1 ? decodeUserText(item.portion) : `${servings} × ${decodeUserText(item.portion)}`.slice(0, 200),
    calories: Math.round(item.calories * servings),
    proteinG: round1(item.proteinG * servings),
    ...(item.amountGuess === true ? { amountGuess: true } : {}),
  });
  return parsed.success ? parsed.data : null;
};

/**
 * `formatFor` builds `output_config.format` from the zod schema. The real client passes the SDK's
 * `zodOutputFormat`, which `messages.parse` needs to fill `parsed_output`.
 */
export function createEstimator(deps: {
  client: AnthropicLike;
  model: string;
  effort?: Effort;
  formatFor?: (schema: typeof ModelEstimate) => unknown;
  /** Told the class and HTTP status of a failed call, never the request or the key. */
  onError?: (info: { name: string; status?: number }) => void;
}): Estimator {
  const format = deps.formatFor ? deps.formatFor(ModelEstimate) : { type: 'json_schema', schema: z.toJSONSchema(ModelEstimate) };

  return {
    model: deps.model,
    async estimate(input) {
      let response: Awaited<ReturnType<AnthropicLike['messages']['parse']>>;
      try {
        response = await deps.client.messages.parse({
          model: deps.model,
          max_tokens: MAX_TOKENS,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userPrompt(input) }],
          output_config: { effort: deps.effort ?? 'low', format },
        });
      } catch (error) {
        const info = errorInfo(error);
        deps.onError?.(info);
        const usage = unbilledUsage(info);
        return { status: 'failed', items: [], error: 'model', ...(usage ? { usage } : {}) };
      }

      const usage = usageOf(response);
      const output = response.stop_reason === 'refusal' ? null : response.parsed_output;
      const checked = output ? ModelEstimate.safeParse(keepOnlyTrue(output)) : null;
      if (!checked?.success) return { status: 'failed', items: [], error: 'model', usage };
      if (!withinCaps(checked.data)) return { status: 'failed', items: [], error: 'model_output_invalid', usage };

      const fixed = (input.items ?? []).filter((item) => item.fixed);
      // The model was told to leave fixed rows out; one it returned anyway is dropped, not doubled
      const isFixed = (item: ModelEstimate['items'][number]) =>
        fixed.some((f) => f.name.trim() === decodeUserText(item.name).trim() && f.portion.trim() === decodeUserText(item.portion).trim());
      // The same for a food the user removed: it never comes back (trimmed, case-insensitive)
      const items = checked.data.items.filter((item) => !isFixed(item) && !isRemoved(decodeUserText(item.name), input.removed)).map((item) => toItem(item, input.servings));
      if (items.some((item) => item === null)) return { status: 'failed', items: [], error: 'model_output_invalid', usage };
      if (items.length === 0 && fixed.length === 0) return { status: 'failed', items: [], error: 'model', usage };
      if (fixed.length + items.length > MAX_ITEMS) return { status: 'failed', items: [], error: 'model_output_invalid', usage };

      return {
        status: checked.data.confidence === 'low' ? 'low' : 'done',
        // portion-questions.md §1: the flag under the code limits (never on a fixed row, at most 3)
        items: limitAmountGuesses([...fixed, ...(items as MealItem[])]),
        notes: decodeUserText(checked.data.notes).trim() || undefined,
        usage,
      };
    },
  };
}
