/**
 * Day tags' check-in rule (docs/contracts/day-tags.md §3) against Server's vectors
 * (server/tests/fixtures/checkin/context-tag-vectors.json v1.1, 35 cases; #1011 added four), through the shared
 * functions as the app imports them: `contextTagFor` (run on the phone, Period included) and
 * `checkInDecision` with its result as `contextTag`.
 */
import { checkInDecision, contextTagFor, DAY_TAG_RECENT_DAYS, DAY_TAG_SINCE_DAYS } from '@nokaru/shared';

import rawVectors from '../../../../../server/tests/fixtures/checkin/context-tag-vectors.json';

type Case<I> = { name: string; input: I; expected: unknown };
const vectors = rawVectors as unknown as {
  version: string;
  constants: { sinceDays: number; recentDays: number };
  contextTagFor: Case<Parameters<typeof contextTagFor>[0]>[];
  checkIn: Case<Parameters<typeof checkInDecision>[0]>[];
};
const rows = <I>(cases: Case<I>[]) => cases.map((c) => [c.name, c] as const);

it('are the agreed 35 vectors (v1.1), with the contract constants', () => {
  expect(vectors.version).toBe('1.1');
  expect([vectors.contextTagFor.length, vectors.checkIn.length]).toEqual([22, 13]);
  expect(vectors.constants).toEqual({ sinceDays: DAY_TAG_SINCE_DAYS, recentDays: DAY_TAG_RECENT_DAYS });
});

it.each(rows(vectors.contextTagFor))('contextTagFor: %s', (_name, c) => {
  expect(contextTagFor(c.input)).toEqual(c.expected);
});

it.each(rows(vectors.checkIn))('checkInDecision: %s', (_name, c) => {
  expect(checkInDecision(c.input)).toEqual(c.expected);
});
