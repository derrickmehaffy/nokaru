/**
 * Supersets in a session (supersets.md, #956): pairing adjacent lifts, unpairing, the saved groups
 * pruned to done lifts, a stored draft's groups checked, plan-day groups and a repeat's. Synthetic data.
 */
import { loadDraft, saveDraft, toSessionInput, toggleSetDone, type GymDraft } from '../draft';
import { liveDraft, T0 } from '../live/testing';
import { REST_SECONDS } from '../plan';
import { groupOf, groupsForRepeat, groupsFromPlanDay, liftOrder, pairPartner, pairWithNext, storedGroups, unpair } from '../supersets';

const rest = () => REST_SECONDS;
const tickWorking = (d: GymDraft, key: string): GymDraft => {
  const sets = d.exercises[key as never].sets;
  const row = sets.findIndex((s) => !s.warmup && !s.done);
  return { ...d, exercises: { ...d.exercises, [key]: { ...d.exercises[key as never], sets: toggleSetDone(sets, row, T0) } } };
};

it('pairs a lift with the next one in the day\'s order, for this session; never twice; unpair undoes it', () => {
  const d = liveDraft();
  const [a, b, c] = liftOrder(d);
  expect(pairPartner(d, a!)).toBe(b);
  const p = pairWithNext(d, a!, rest);
  expect(groupOf(p, b!)).toEqual({ lifts: [a, b], restBetweenSec: 0, restAfterSec: REST_SECONDS });
  // Neither lift of a pair pairs again, and b's next (c) can't take b
  expect(pairPartner(p, a!)).toBeNull();
  expect(pairPartner(p, b!)).toBeNull();
  expect(pairPartner(p, c!)).not.toBeNull();
  expect(unpair(p, b!).groups).toBeUndefined();
});

it('a finished lift can\'t pair; the last lift has no next', () => {
  let d = liveDraft();
  const order = liftOrder(d);
  for (let i = 0; i < 10; i++) d = tickWorking(d, order[0]!);
  expect(pairPartner(d, order[0]!)).toBeNull();
  expect(pairPartner(d, order[order.length - 1]!)).toBeNull();
});

it('the session saves each group pruned to lifts with a done working set', () => {
  const d0 = liveDraft();
  const [a, b, c] = liftOrder(d0);
  let d = pairWithNext(pairWithNext(d0, a!, rest), c!, rest);
  d = tickWorking(tickWorking(d, a!), b!);
  // c is ticked but its partner isn't: that group drops
  d = tickWorking(d, c!);
  expect(toSessionInput(d, T0 + 3_600_000).supersets).toEqual([{ exerciseIds: [a, b] }]);
  expect(toSessionInput(liveDraft(), T0 + 3_600_000)).not.toHaveProperty('supersets');
});

it('a stored draft keeps its groups; unknown keys, overlaps and short groups drop', () => {
  const d0 = liveDraft();
  const [a, b, c] = liftOrder(d0);
  saveDraft(pairWithNext(d0, a!, rest));
  expect(loadDraft()?.groups).toEqual([{ lifts: [a, b], restBetweenSec: 0, restAfterSec: REST_SECONDS }]);
  const keys = new Set([a!, b!, c!]);
  expect(
    storedGroups(
      [
        { lifts: [a, 'nope'], restBetweenSec: 0, restAfterSec: 90 },
        { lifts: [a, b], restBetweenSec: 999, restAfterSec: 1 },
        { lifts: [b, c], restBetweenSec: 0, restAfterSec: 90 },
        'junk',
      ],
      keys,
    ),
  ).toEqual([{ lifts: [a, b], restBetweenSec: 120, restAfterSec: 15 }]);
});

it('a plan day\'s groups by the lifts\' exerciseIds, only groups valid on that day', () => {
  const day = {
    lifts: [
      { key: 'k1', exerciseId: 'leg-press' },
      { key: 'k2', exerciseId: 'seated-row' },
      { key: 'k3', exerciseId: 'chest-press' },
    ],
    supersets: [{ keys: ['k1', 'k2'], restBetweenSec: 15, restAfterSec: 120 }],
  };
  expect(groupsFromPlanDay(day)).toEqual([{ lifts: ['leg-press', 'seated-row'], restBetweenSec: 15, restAfterSec: 120 }]);
  // Not adjacent: not valid on the day, so not used
  expect(groupsFromPlanDay({ ...day, supersets: [{ keys: ['k1', 'k3'], restAfterSec: 120 }] })).toEqual([]);
});

it('a repeat copies a group only for the lifts it has, while 2 or more remain', () => {
  const d = liveDraft();
  const [a, b, c] = liftOrder(d);
  expect(groupsForRepeat([{ exerciseIds: [a!, b!] }, { exerciseIds: [c!, 'not-here'] }], d, rest)).toEqual([{ lifts: [a, b], restBetweenSec: 0, restAfterSec: REST_SECONDS }]);
  expect(groupsForRepeat(null, d, rest)).toEqual([]);
});

