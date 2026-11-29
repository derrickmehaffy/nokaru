/** USD per million tokens, input and output (Claude API list prices, 2026-11). */
export const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
};

/** The dearest listed price: what a model missing from the table is charged, so the budget errs safe. */
export const DEAREST = Object.values(PRICES).reduce((a, b) => (a.output >= b.output ? a : b));

export const costUsd = (model: string, inputTokens: number, outputTokens: number): number => {
  const p = PRICES[model] ?? DEAREST;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
};

/** The same tokens at the dearest listed price. */
export const dearestCostUsd = (inputTokens: number, outputTokens: number): number =>
  (inputTokens * DEAREST.input + outputTokens * DEAREST.output) / 1_000_000;

/**
 * What a call is charged in the ledger. When a server-side fallback ran, both the declined run and
 * the rescue may bill, and the rescue bills at the model that served it, so both are counted, the
 * rescue at the serving model's price (the dearest if it isn't listed). Errs high on purpose.
 */
export const callCostUsd = (
  model: string,
  usage: { inputTokens: number; outputTokens: number; servedBy?: string; fallback?: boolean }
): number =>
  costUsd(model, usage.inputTokens, usage.outputTokens) +
  (usage.fallback ? costUsd(usage.servedBy ?? '', usage.inputTokens, usage.outputTokens) : 0);
