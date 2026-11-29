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
 * What a call is charged in the ledger: each attempt the API reports (`usage.iterations`) at its own
 * model's price, the requested model where the attempt names none. That covers a decline before
 * any output (billed at its real tokens, often none) and one mid-stream (its partial output), plus
 * the rescue at the fallback model's price. Without iterations, the top-level usage at the requested
 * model. An unlisted model is charged at the dearest listed price.
 */
export const callCostUsd = (
  model: string,
  usage: { inputTokens: number; outputTokens: number; attempts?: Array<{ model: string | null; inputTokens: number; outputTokens: number }> }
): number =>
  usage.attempts?.length
    ? usage.attempts.reduce((sum, a) => sum + costUsd(a.model ?? model, a.inputTokens, a.outputTokens), 0)
    : costUsd(model, usage.inputTokens, usage.outputTokens);
