import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

import { createEstimator, type AnthropicLike, type Effort, type Estimator, type ParseParams } from './index';
import { createPhotoEstimator, type PhotoClientLike, type PhotoEstimator } from './photo';
import { createPackagePhotoEstimator, type PackageClientLike, type PackagePhotoEstimator } from './package-photo';
import { createRecipePhotoEstimator, type RecipeClientLike, type RecipePhotoEstimator } from './recipe-photo';

/** The model and effort chosen by the 2026-11-28 tuning round (scripts/golden/tune.ts). */
export const DEFAULT_TEXT_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_TEXT_EFFORT: Effort = 'low';

/** The photo model and effort (AI_MODEL_PHOTO, AI_EFFORT_PHOTO): vision on Sonnet 5.5, low effort. */
export const DEFAULT_PHOTO_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_PHOTO_EFFORT: Effort = 'low';

/**
 * Models that take server-side refusal fallbacks (`fallbacks: "default"`, beta
 * `server-side-fallback-2026-07-01`): a policy decline is re-run on a fallback model inside the
 * same call instead of failing the estimate. Haiku 5.5 has none, so it uses the plain endpoint.
 */
const WITH_FALLBACKS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']);
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Whether calls to `model` may be re-run on a fallback model (and so may bill twice). */
export const hasFallbacks = (model: string): boolean => WITH_FALLBACKS.has(model);

/** What the adapter needs of the SDK client (the real one, or a fake in tests). */
export interface SdkLike {
  messages: { parse(params: unknown): Promise<unknown> };
  beta: { messages: { parse(params: unknown): Promise<unknown> } };
}

/**
 * The estimator's `AnthropicLike` over the SDK: the plain `messages.parse`, or, for a model with
 * fallbacks, `beta.messages.parse` with them on. A refusal of the whole chain still comes back as
 * `stop_reason: 'refusal'`, which the estimator maps to `failed`.
 */
export const sdkAdapter = (client: SdkLike, model: string): { client: AnthropicLike; formatFor: (s: never) => unknown } => {
  const fallbacks = WITH_FALLBACKS.has(model);
  return {
    client: {
      messages: {
        parse: (params: ParseParams) =>
          (fallbacks
            ? client.beta.messages.parse({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' })
            : client.messages.parse(params)) as ReturnType<AnthropicLike['messages']['parse']>,
      },
    },
    formatFor: (schema: never) => (fallbacks ? betaZodOutputFormat(schema) : zodOutputFormat(schema)),
  };
};

/**
 * The real estimator: the Anthropic SDK's `parse` with structured output. Reads the key from
 * ANTHROPIC_API_KEY (the SDK's default). One retry on transient errors keeps a meal create from
 * waiting long; a failure still saves the meal with estimateStatus 'failed'.
 */
export function createAnthropicEstimator({
  apiKey,
  model,
  effort,
  onError,
}: {
  apiKey?: string;
  model: string;
  effort?: Effort;
  onError?: (info: { name: string; status?: number }) => void;
}): Estimator {
  const sdk = new Anthropic({ apiKey, maxRetries: 1, timeout: 30_000 });
  const adapter = sdkAdapter(sdk as unknown as SdkLike, model);
  return createEstimator({
    client: adapter.client,
    model,
    effort,
    formatFor: adapter.formatFor as never,
    onError,
  });
}

/**
 * The real photo estimator, over the same adapter (fallbacks on for models that have them). A
 * vision call takes longer than a text one, so the timeout is longer; one retry, as for text.
 */
export function createAnthropicPhotoEstimator({
  apiKey,
  model,
  effort,
  onError,
}: {
  apiKey?: string;
  model: string;
  effort?: Effort;
  onError?: (info: { name: string; status?: number }) => void;
}): PhotoEstimator {
  const sdk = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  const adapter = sdkAdapter(sdk as unknown as SdkLike, model);
  return createPhotoEstimator({
    client: adapter.client as unknown as PhotoClientLike,
    model,
    effort,
    formatFor: adapter.formatFor as never,
    onError,
  });
}

/** The real recipe reader (recipe-import.md §2), over the same adapter as the photo estimator. */
export function createAnthropicRecipePhotoEstimator({
  apiKey,
  model,
  effort,
  onError,
}: {
  apiKey?: string;
  model: string;
  effort?: Effort;
  onError?: (info: { name: string; status?: number }) => void;
}): RecipePhotoEstimator {
  const sdk = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  const adapter = sdkAdapter(sdk as unknown as SdkLike, model);
  return createRecipePhotoEstimator({
    client: adapter.client as unknown as RecipeClientLike,
    model,
    effort,
    formatFor: adapter.formatFor as never,
    onError,
  });
}

/** The real package reader (package-photos.md §1), over the same adapter as the photo estimator. */
export function createAnthropicPackagePhotoEstimator({
  apiKey,
  model,
  effort,
  onError,
}: {
  apiKey?: string;
  model: string;
  effort?: Effort;
  onError?: (info: { name: string; status?: number }) => void;
}): PackagePhotoEstimator {
  const sdk = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  const adapter = sdkAdapter(sdk as unknown as SdkLike, model);
  return createPackagePhotoEstimator({
    client: adapter.client as unknown as PackageClientLike,
    model,
    effort,
    formatFor: adapter.formatFor as never,
    onError,
  });
}
