import type { AnthropicLike, ModelEstimate, ParseParams } from '../../src/services/estimator';

export type FakeReply =
  | {
      kind: 'ok';
      output: ModelEstimate;
      usage?: { input_tokens: number; output_tokens: number };
      fallbackTo?: string;
      /** Output tokens of the declined attempt: 0 = declined before any output, >0 = mid-stream */
      declinedOutputTokens?: number;
    }
  | { kind: 'refusal' }
  | { kind: 'unparsed' }
  | { kind: 'throw'; error?: Error };

/** A stand-in for the Anthropic client: records every call, answers from a queue (last reply repeats). */
export function fakeAnthropic(...replies: FakeReply[]) {
  return fakeAnthropicWithLatency(0, ...replies);
}

/** The same fake, answering after `latencyMs` (a realistic model call). */
export function fakeAnthropicWithLatency(latencyMs: number, ...replies: FakeReply[]) {
  const calls: ParseParams[] = [];
  const queue = [...replies];
  const client: AnthropicLike = {
    messages: {
      async parse(params) {
        calls.push(params);
        if (latencyMs > 0) await new Promise((r) => setTimeout(r, latencyMs));
        const reply = queue.length > 1 ? queue.shift()! : queue[0];
        const usage = { input_tokens: 900, output_tokens: 300 };
        if (!reply || reply.kind === 'throw') throw reply?.error ?? new Error('boom');
        if (reply.kind === 'refusal') return { stop_reason: 'refusal', parsed_output: null, usage };
        if (reply.kind === 'unparsed') return { stop_reason: 'max_tokens', parsed_output: null, usage };
        if (reply.fallbackTo) {
          return {
            stop_reason: 'end_turn',
            parsed_output: reply.output,
            model: reply.fallbackTo,
            usage: {
              ...(reply.usage ?? usage),
              iterations: [
                { type: 'message', model: null, input_tokens: 900, output_tokens: reply.declinedOutputTokens ?? 0 },
                { type: 'fallback_message', model: reply.fallbackTo, input_tokens: 900 + (reply.declinedOutputTokens ?? 0), output_tokens: 300 },
              ],
            },
          };
        }
        return { stop_reason: 'end_turn', parsed_output: reply.output, usage: reply.usage ?? usage };
      },
    },
  };
  return { client, calls, push: (r: FakeReply) => queue.push(r) };
}

/** A typical answer: items summing to 620 kcal / 32 g, with totals the model got wrong on purpose. */
export const burgerEstimate: ModelEstimate = {
  items: [
    { name: 'Cheeseburger', portion: '1 burger, 1/4 lb patty', calories: 480, proteinG: 28 },
    { name: 'Ketchup', portion: '1 tbsp', calories: 20, proteinG: 0 },
    { name: 'Side salad with ranch', portion: '1 small bowl', calories: 120, proteinG: 4 },
  ],
  confidence: 'high',
  notes: 'Assumed a standard quarter-pound patty with one slice of cheese.',
};
