import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

import { createEstimator, type AnthropicLike, type Estimator } from './index';

/**
 * The real estimator: the Anthropic SDK's `messages.parse` with structured output. Reads the key
 * from ANTHROPIC_API_KEY (the SDK's default). One retry on transient errors keeps a meal create
 * from waiting long; a failure still saves the meal with estimateStatus 'failed'.
 */
export function createAnthropicEstimator({
  apiKey,
  model,
  onError,
}: {
  apiKey?: string;
  model: string;
  onError?: (info: { name: string; status?: number }) => void;
}): Estimator {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 30_000 });
  return createEstimator({
    client: client as unknown as AnthropicLike,
    model,
    formatFor: (schema) => zodOutputFormat(schema),
    onError,
  });
}
