import { z } from 'zod';

import { MealItem } from '../../shared/schemas';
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
  output_config: { effort: 'low'; format: unknown };
}

/** The part of the Anthropic client the estimator uses: `messages.parse`. Tests pass a fake. */
export interface AnthropicLike {
  messages: {
    parse(params: ParseParams): Promise<{
      stop_reason: string | null;
      parsed_output: ModelEstimate | null;
      usage: { input_tokens: number; output_tokens: number };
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
  error?: 'model';
  usage?: { inputTokens: number; outputTokens: number };
}

export interface Estimator {
  estimate(input: EstimateInput): Promise<EstimateResult>;
}

export const MAX_TOKENS = 8_000;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Scales a model item by servings and checks it against the shared MealItem schema. */
const toItem = (item: ModelEstimate['items'][number], servings: number): MealItem | null => {
  const parsed = MealItem.safeParse({
    name: item.name.trim().slice(0, 200),
    portion: servings === 1 ? item.portion.slice(0, 200) : `${servings} × ${item.portion}`.slice(0, 200),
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
  formatFor?: (schema: typeof ModelEstimate) => unknown;
}): Estimator {
  const format = deps.formatFor ? deps.formatFor(ModelEstimate) : { type: 'json_schema', schema: z.toJSONSchema(ModelEstimate) };

  return {
    async estimate(input) {
      let response: Awaited<ReturnType<AnthropicLike['messages']['parse']>>;
      try {
        response = await deps.client.messages.parse({
          model: deps.model,
          max_tokens: MAX_TOKENS,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userPrompt(input) }],
          output_config: { effort: 'low', format },
        });
      } catch {
        return { status: 'failed', items: [], error: 'model' };
      }

      const usage = { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
      const output = response.stop_reason === 'refusal' ? null : response.parsed_output;
      const checked = output ? ModelEstimate.safeParse(output) : null;
      if (!checked?.success) return { status: 'failed', items: [], error: 'model', usage };

      const items = checked.data.items
        .map((item) => toItem(item, input.servings))
        .filter((item): item is MealItem => item !== null);
      if (items.length === 0) return { status: 'failed', items: [], error: 'model', usage };

      return {
        status: checked.data.confidence === 'low' ? 'low' : 'done',
        items,
        notes: checked.data.notes.trim() || undefined,
        usage,
      };
    },
  };
}
