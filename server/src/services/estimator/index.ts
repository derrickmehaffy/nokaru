import { z } from 'zod';

import { MAX_ITEMS, MealItem } from '../../shared/schemas';
import { SYSTEM_PROMPT, userPrompt } from './prompt';

/**
 * What the model is asked to return (structured output). Bounds are checked after parsing with the
 * shared MealItem schema instead of in here, so the JSON schema sent to the API stays simple.
 */
export const ModelEstimate = z.object({
  items: z.array(
    z.object({ name: z.string(), portion: z.string(), calories: z.number(), proteinG: z.number() })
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
      usage: { input_tokens: number; output_tokens: number; iterations?: Array<{ type: string }> | null };
      /** The model that served the answer (a fallback model, when one ran) */
      model?: string;
    }>;
  };
}

export interface EstimateInput {
  description: string;
  servings: number;
  restaurantPortion: boolean;
}

export interface EstimateResult {
  status: 'done' | 'low' | 'failed';
  items: MealItem[];
  notes?: string;
  error?: 'model' | 'model_output_invalid';
  /** `fallback`: a server-side fallback ran, and `servedBy` answered */
  usage?: { inputTokens: number; outputTokens: number; servedBy?: string; fallback?: boolean };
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

/** Scales a model item by servings and checks it against the shared MealItem schema. */
/**
 * Hard caps on what the model may return, checked before anything is stored. Output that breaks
 * one is not trimmed or partly kept: the estimate fails (`model_output_invalid`), so an injected
 * "1e12 kcal" can never reach a database column.
 */
export const OUTPUT_CAPS = { items: MAX_ITEMS, itemKcal: 5000, itemProteinG: 500, nameChars: 200, portionChars: 200, notesChars: 2000 };

const withinCaps = (output: ModelEstimate): boolean =>
  output.items.length <= OUTPUT_CAPS.items &&
  output.notes.length <= OUTPUT_CAPS.notesChars &&
  output.items.every(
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

const toItem = (item: ModelEstimate['items'][number], servings: number): MealItem | null => {
  const parsed = MealItem.safeParse({
    name: item.name.trim(),
    portion: servings === 1 ? item.portion : `${servings} × ${item.portion}`.slice(0, 200),
    calories: Math.round(item.calories * servings),
    proteinG: round1(item.proteinG * servings),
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
        const e = error as { name?: string; constructor?: { name?: string }; status?: number };
        deps.onError?.({ name: e?.constructor?.name ?? e?.name ?? 'Error', status: typeof e?.status === 'number' ? e.status : undefined });
        return { status: 'failed', items: [], error: 'model' };
      }

      const fallback = (response.usage.iterations ?? []).some((entry) => entry.type === 'fallback_message');
      const usage = {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        ...(fallback ? { fallback: true, servedBy: response.model } : {}),
      };
      const output = response.stop_reason === 'refusal' ? null : response.parsed_output;
      const checked = output ? ModelEstimate.safeParse(output) : null;
      if (!checked?.success) return { status: 'failed', items: [], error: 'model', usage };
      if (!withinCaps(checked.data)) return { status: 'failed', items: [], error: 'model_output_invalid', usage };

      const items = checked.data.items.map((item) => toItem(item, input.servings));
      if (items.some((item) => item === null)) return { status: 'failed', items: [], error: 'model_output_invalid', usage };
      if (items.length === 0) return { status: 'failed', items: [], error: 'model', usage };

      return {
        status: checked.data.confidence === 'low' ? 'low' : 'done',
        items: items as MealItem[],
        notes: checked.data.notes.trim() || undefined,
        usage,
      };
    },
  };
}
