/**
 * The maintenance vectors (maintenance.md §3c, #958), read straight from the server's fixture (no app
 * copy) and run through @nokaru/shared's `goalCheckInDecision`: the app has no rules of its own.
 * Every offer key, reason and option a vector returns must have its words in the check-in copy, and
 * the offer card must word every option kind.
 */
import { goalCheckInDecision, type GoalCheckInDecision, type GoalCheckInInput } from '@nokaru/shared';

import rawVectors from '../../../../../server/tests/fixtures/checkin/maintenance-vectors.json';
import { acceptedText, optionText } from '../cards/OfferCard';
import { checkinCopy } from '../copy';

type Case = { name: string; over: Partial<GoalCheckInInput>; expected: GoalCheckInDecision };
const vectors = rawVectors as unknown as { version: string; base: GoalCheckInInput; cases: Case[] };
const inputOf = (over: Partial<GoalCheckInInput>): GoalCheckInInput => ({ ...vectors.base, ...over });

describe('maintenance vectors', () => {
  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(goalCheckInDecision(inputOf(c.over))).toEqual(c.expected);
  });

  it('every offer key a vector returns has its words, and every option is worded', () => {
    for (const c of vectors.cases) {
      const offer = c.expected.offer;
      if (!offer) continue;
      expect(checkinCopy[offer.key]).toEqual(expect.any(String));
      for (const o of offer.options) {
        expect(optionText(o, 1200)).not.toMatch(/\{|\}|undefined/);
        expect(acceptedText(o, offer.key)).not.toMatch(/\{|\}|undefined/);
      }
    }
  });

  it('the steady reason has its line, and maintain copy never promises a quick effect (Research)', () => {
    expect(vectors.cases.some((c) => c.expected.noOfferReason === 'steady')).toBe(true);
    expect(checkinCopy['offer.steady.inBand']).toEqual(expect.any(String));
    const steadyCopy = (Object.keys(checkinCopy) as (keyof typeof checkinCopy)[])
      .filter((k) => k.startsWith('offer.steady') || k.startsWith('offer.maintain') || k === 'offer.accepted.kcal.steady')
      .map((k) => checkinCopy[k]);
    for (const line of steadyCopy) expect(line).not.toMatch(/\b(quick|quickly|fast|soon|right away|immediately)\b/i);
    expect(checkinCopy['offer.steady.note']).toMatch(/few weeks/);
  });
});
