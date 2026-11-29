/** USD per million tokens, input and output. */
export const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
};

/** A model missing from the table is charged at the dearest listed price, so the budget errs safe. */
const FALLBACK = Object.values(PRICES).reduce((a, b) => (a.output >= b.output ? a : b));

export const costUsd = (model: string, inputTokens: number, outputTokens: number): number => {
  const p = PRICES[model] ?? FALLBACK;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
};
