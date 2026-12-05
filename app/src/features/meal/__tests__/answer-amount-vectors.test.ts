import fs from 'node:fs';
import path from 'node:path';

import { answerAmount, type AmountSize, type MeasuredItem } from '@nokaru/shared';

/**
 * The shared "About how much?" vectors (docs/contracts/portion-questions.md §2), run in the app's
 * own test runtime against the same `@nokaru/shared` helper the server tests. The file lives with
 * the server fixtures; there is only one copy.
 */
const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', '..', 'server', 'tests', 'fixtures', 'portion-questions', 'answer-amount-vectors.json'), 'utf8'),
) as {
  answer: { note: string; input: { item: MeasuredItem; size: string }; expected: unknown }[];
};

describe('answer-amount vectors in the app', () => {
  it('has all 19 cases', () => {
    expect(vectors.answer.length).toBe(19);
  });
  it.each(vectors.answer.map((c) => [c.note, c] as const))('%s', (_, c) => {
    expect(answerAmount(c.input.item, c.input.size as AmountSize)).toEqual(c.expected);
  });
});
