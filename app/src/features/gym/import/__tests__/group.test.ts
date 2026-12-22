/** Rows → sessions (#955): grouping, limits, the local times and the stable ids. Synthetic rows. */
import { ClientId } from '@nokaru/shared';

import type { ImportRow } from '../formats';
import { groupRows, parseLocal, stableClientId } from '../group';

const row = (o: Partial<ImportRow>): ImportRow => ({
  sessionKey: 'k1',
  start: '2025-03-04 18:02:00',
  end: null,
  durationMin: 65,
  title: 'Leg day',
  exercise: 'Leg Press',
  order: 1,
  warmup: false,
  tag: null,
  weight: 27.9,
  unit: null,
  reps: 10,
  rpe: null,
  cardio: false,
  ...o,
});

it('local times: Strong\'s and Hevy\'s forms, in this phone\'s zone', () => {
  expect(parseLocal('2025-03-04 18:02:00')).toBe(new Date(2025, 2, 4, 18, 2, 0).getTime());
  expect(parseLocal('5 Mar 2025, 07:10')).toBe(new Date(2025, 2, 5, 7, 10).getTime());
  expect(parseLocal('yesterday')).toBeNull();
});

it('a stable id: the same text, the same valid v4 id; another text, another id', () => {
  const a = stableClientId('strong k1 acct');
  expect(ClientId.safeParse(a).success).toBe(true);
  expect(stableClientId('strong k1 acct')).toBe(a);
  expect(stableClientId('strong k2 acct')).not.toBe(a);
  expect(stableClientId('strong k1 other')).not.toBe(a);
});

it('groups by session, lifts in first-seen order, the end from the duration; the unit picked for Strong', () => {
  const g = groupRows([row({}), row({ reps: 9 }), row({ exercise: 'Seated Row', weight: 18.2, reps: 12 }), row({ sessionKey: 'k2', start: '2025-03-06 07:00:00' })], 'strong', 'kg', 'acct');
  expect(g.sessions).toHaveLength(2);
  const s = g.sessions[0]!;
  expect(s.localDate).toBe('2025-03-04');
  expect(Date.parse(s.endedAt) - Date.parse(s.startedAt)).toBe(65 * 60_000);
  expect(s.lifts.map((l) => [l.name, l.sets.length])).toEqual([['Leg Press', 2], ['Seated Row', 1]]);
  expect(s.lifts[0]!.sets[0]).toMatchObject({ weight: 27.9, unit: 'kg', reps: 10 });
});

it('skips and counts cardio, sets over the limits and rows with no date; a warm-up never carries a tag', () => {
  const g = groupRows([row({ cardio: true }), row({ reps: 51 }), row({ weight: 2500 }), row({ start: 'soon' }), row({ warmup: true, tag: 'drop' })], 'strong', 'lb', 'acct');
  expect(g.skipped).toEqual({ cardio: 1, overLimits: 2, noDate: 1, outOfRange: 0 });
  expect(g.sessions[0]!.lifts[0]!.sets).toEqual([{ warmup: true, tag: null, weight: 27.9, unit: 'lb', reps: 10, rpe: null }]);
});

it('only the server\'s window: from 2010-01-01 to two days ahead; outside, counted', () => {
  const now = new Date(2025, 5, 1).getTime();
  const g = groupRows([row({ start: '2009-12-31 10:00:00', sessionKey: 'a' }), row({ start: '2025-06-10 10:00:00', sessionKey: 'b' }), row({ start: '2010-01-01 10:00:00', sessionKey: 'c' })], 'strong', 'kg', 'acct', now);
  expect(g.skipped.outOfRange).toBe(2);
  expect(g.sessions.map((s) => s.localDate)).toEqual(['2010-01-01']);
});

it('the same rows twice give the same ids (a re-import adds nothing)', () => {
  const a = groupRows([row({})], 'hevy', 'kg', 'acct').sessions.map((s) => s.clientId);
  const b = groupRows([row({})], 'hevy', 'kg', 'acct').sessions.map((s) => s.clientId);
  expect(a).toEqual(b);
});
