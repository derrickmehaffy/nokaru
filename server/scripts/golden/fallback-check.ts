/**
 * One live call through the production estimator path (the default model, with server-side
 * refusal fallbacks on), to check what the API returns and what the ledger would record.
 * Approved as a one-off; not CI. `npm run golden:fallback-check` (needs ANTHROPIC_API_KEY in
 * server/.env; never printed).
 */
import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';

import { createEstimator } from '../../src/services/estimator';
import { DEFAULT_TEXT_EFFORT, DEFAULT_TEXT_MODEL, sdkAdapter, type SdkLike } from '../../src/services/estimator/anthropic';
import { callCostUsd } from '../../src/services/estimator/prices';

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('Refusing to run: ANTHROPIC_API_KEY is not set.');
    process.exit(2);
  }
  const sdk = new Anthropic({ apiKey, maxRetries: 0, timeout: 60_000 }) as unknown as SdkLike;

  // Record the raw answer as the estimator receives it
  let raw: Record<string, unknown> | undefined;
  const recording: SdkLike = {
    messages: { parse: async (p) => (raw = (await sdk.messages.parse(p)) as Record<string, unknown>) },
    beta: { messages: { parse: async (p) => (raw = (await sdk.beta.messages.parse(p)) as Record<string, unknown>) } },
  };
  const adapter = sdkAdapter(recording, DEFAULT_TEXT_MODEL);
  const estimator = createEstimator({
    client: adapter.client,
    model: DEFAULT_TEXT_MODEL,
    effort: DEFAULT_TEXT_EFFORT,
    formatFor: adapter.formatFor as never,
    onError: (e) => console.log('call failed:', e),
  });

  const result = await estimator.estimate({ description: 'Two scrambled eggs and a slice of buttered toast', servings: 1, restaurantPortion: false });
  const usage = (raw?.usage ?? {}) as Record<string, unknown>;
  const fallbackFired = Array.isArray(usage.iterations) && usage.iterations.some((e: { type?: string }) => e?.type === 'fallback_message');
  const fallbackBlocks = Array.isArray(raw?.content) ? (raw.content as Array<{ type: string }>).filter((b) => b.type === 'fallback') : [];

  console.log(
    JSON.stringify(
      {
        requestedModel: DEFAULT_TEXT_MODEL,
        effort: DEFAULT_TEXT_EFFORT,
        response: {
          model: raw?.model,
          stop_reason: raw?.stop_reason,
          usage,
          contentTypes: Array.isArray(raw?.content) ? (raw.content as Array<{ type: string }>).map((b) => b.type) : undefined,
          fallbackBlocks: fallbackBlocks.length,
        },
        fallbackFired,
        estimate: { status: result.status, error: result.error, items: result.items.length, kcal: result.items.reduce((s, i) => s + i.calories, 0) },
        ledgerRow: result.usage
          ? {
              model: result.usage.fallback && result.usage.servedBy ? result.usage.servedBy : DEFAULT_TEXT_MODEL,
              inputTokens: result.usage.inputTokens,
              outputTokens: result.usage.outputTokens,
              costUsd: callCostUsd(DEFAULT_TEXT_MODEL, result.usage),
            }
          : null,
      },
      null,
      2
    )
  );
}

void main();
