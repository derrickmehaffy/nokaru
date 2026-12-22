/**
 * Supersets in a session (supersets.md, #956): pairing adjacent lifts, unpairing, the saved groups
 * pruned to done lifts, a stored draft's groups checked, plan-day groups and a repeat's. Synthetic data.
 */
import { currentSlot, doLater, loadDraft, nextSlotAfter, slotOrder, saveDraft, toSessionInput, toggleSetDone, type GymDraft } from '../draft';
import { buildSnapshot, liftExerciseId, liveQueue } from '../live/snapshot';
import { liveDraft, T0 } from '../live/testing';
import type { SlotId } from '../library';
import { REST_SECONDS } from '../plan';
import { skipForSession } from '../swap';
import { groupOf, groupRestSec, liftRestSec, groupStep, groupsForRepeat, groupsFromPlanDay, liftOrder, pairPartner, pairWithNext, storedGroups, unpair } from '../supersets';

const rest = () => REST_SECONDS;
const tickWorking = (d: GymDraft, key: string): GymDraft => {
  const sets = d.exercises[key as SlotId].sets;
  const row = sets.findIndex((s) => !s.warmup && !s.done);
  return { ...d, exercises: { ...d.exercises, [key]: { ...d.exercises[key as SlotId], sets: toggleSetDone(sets, row, T0) } } };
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


describe('rounds (supersets.md §2)', () => {
  type S = { warmup?: boolean; done?: boolean; at?: number };
  const rows = (xs: S[]) => xs.map((x, i) => ({ setIndex: x.warmup ? 0 : i + 1, warmup: x.warmup === true, reps: 10, done: x.done === true, ...(x.done ? { doneAt: x.at ?? T0 + i } : {}) }));
  /** A pair (or trio) of the day's first lifts with these sets, rests 0 / 120. */
  const day = (...lifts: S[][]): { d: GymDraft; k: string[] } => {
    const base = liveDraft();
    const k = liftOrder(base).slice(0, lifts.length);
    const exercises = { ...base.exercises } as Record<string, (typeof base.exercises)[keyof typeof base.exercises]>;
    k.forEach((key, i) => (exercises[key] = { ...exercises[key]!, sets: rows(lifts[i]!) as never }));
    return { d: { ...base, exercises: exercises as never, groups: [{ lifts: k, restBetweenSec: 0, restAfterSec: 120 }] }, k };
  };
  const W = (done = false): S => ({ done });
  const WU = (done = false): S => ({ warmup: true, done });

  it('warm-ups first, A\'s then B\'s, then round 1 from A', () => {
    let { d, k } = day([WU(true), W(), W()], [WU(), W(), W()]);
    expect(groupStep(d, k[0]!)).toEqual({ next: k[1], rest: 'own' });
    ({ d, k } = day([WU(true), W(), W()], [WU(true), W(), W()]));
    expect(groupStep(d, k[1]!)).toEqual({ next: k[0], rest: 'own' });
  });

  it('alternates A1 B1 A2 B2: between within a round, after at its end', () => {
    let { d, k } = day([W(true), W()], [W(), W()]);
    expect(groupStep(d, k[0]!)).toEqual({ next: k[1], rest: 'between' });
    ({ d, k } = day([W(true), W()], [W(true), W()]));
    expect(groupStep(d, k[1]!)).toEqual({ next: k[0], rest: 'after' });
    expect(groupRestSec(d, k[1]!)).toBe(120);
  });

  it('order follows the ticks: B2 before A2 makes A2 next', () => {
    const { d, k } = day([W(true), W()], [W(true), W(true)]);
    expect(groupStep(d, k[1]!)).toEqual({ next: k[0], rest: 'between' });
  });

  it('uneven: A3 B3 ends the round (after), then B4 alone at its own rest', () => {
    let { d, k } = day([W(true), W(true), W(true)], [W(true), W(true), W(), W()]);
    // After A3, B3 is the same round
    expect(groupStep(d, k[0]!)).toEqual({ next: k[1], rest: 'between' });
    ({ d, k } = day([W(true), W(true), W(true)], [W(true), W(true), W(true), W()]));
    expect(groupStep(d, k[1]!)).toEqual({ next: k[1], rest: 'after' });
    ({ d, k } = day([W(true), W(true), W(true)], [W(true), W(true), W(true), W(true), W()]));
    expect(groupStep(d, k[1]!)).toEqual({ next: k[1], rest: 'own' });
    expect(groupRestSec(d, k[1]!)).toBe(REST_SECONDS);
  });

  it('a tri-set: C runs out, A and B keep alternating', () => {
    const { d, k } = day([W(true), W(true), W()], [W(true), W(), W()], [W(true)]);
    expect(groupStep(d, k[0]!)).toEqual({ next: k[1], rest: 'between' });
  });

  it('the group done: no next (the day\'s order takes over); not grouped: null', () => {
    const { d, k } = day([W(true)], [W(true)]);
    expect(groupStep(d, k[1]!)).toEqual({ next: null, rest: 'after' });
    expect(groupStep(liveDraft(), liftOrder(liveDraft())[0]!)).toBeNull();
  });
});

describe('the day follows the rounds: Next, the open card, the live queue', () => {
  it('after A1: Next is B, B\'s card is current, and the queue alternates A B A B', () => {
    const d0 = liveDraft();
    const [a, b] = liftOrder(d0);
    // No warm-ups in the way: tick them off on both lifts first
    let d = pairWithNext(d0, a!, rest);
    for (const k of [a!, b!]) {
      const sets = d.exercises[k as SlotId].sets.map((s) => (s.warmup ? { ...s, done: true, doneAt: T0 } : s));
      d = { ...d, exercises: { ...d.exercises, [k]: { ...d.exercises[k as SlotId], sets } } };
    }
    d = tickWorking(d, a!);
    expect(nextSlotAfter(d, a as never)).toBe(b);
    expect(currentSlot(d)).toBe(b);
    const q = liveQueue(d).map((x) => x.slot);
    expect(q.slice(0, 3)).toEqual([b, a, b]);
  });
});

describe('Do later and Skip on a grouped lift (supersets.md §4)', () => {
  const finish = (d: GymDraft, key: string): GymDraft => {
    const sets = d.exercises[key as SlotId].sets.map((x) => ({ ...x, done: true, doneAt: T0 }));
    return { ...d, exercises: { ...d.exercises, [key]: { ...d.exercises[key as SlotId], sets } } };
  };

  it('Do later on either lift moves the pair together, in its order, after the lifts still to do', () => {
    const d0 = liveDraft();
    const [a, b, c] = liftOrder(d0);
    const d = pairWithNext(d0, a!, rest);
    for (const key of [a!, b!]) {
      const order = slotOrder(doLater(d, key as never, T0));
      expect(order.slice(-2)).toEqual([a, b]);
      expect(order.indexOf(c as never)).toBeLessThan(order.indexOf(a as never));
    }
  });

  it('a finished partner stays where it is: only the lift with sets left moves', () => {
    const d0 = liveDraft();
    const [a, b] = liftOrder(d0);
    const d = finish(pairWithNext(d0, a!, rest), a!);
    const before = slotOrder(d);
    const order = slotOrder(doLater(d, b as never, T0));
    expect(order.indexOf(a as never)).toBe(before.indexOf(a as never));
    expect(order.at(-1)).toBe(b);
  });

  it('an ungrouped lift moves alone, as before', () => {
    const d0 = liveDraft();
    const [a, b, c] = liftOrder(d0);
    const d = pairWithNext(d0, a!, rest);
    const order = slotOrder(doLater(d, c as never, T0));
    expect(order.at(-1)).toBe(c);
    expect(order.indexOf(a as never) + 1).toBe(order.indexOf(b as never));
  });

  it('Skip one lift of a pair: its partner runs alone at its own rest', () => {
    const d0 = liveDraft();
    const [a, b] = liftOrder(d0);
    let d = skipForSession(pairWithNext(d0, a!, rest), b as never);
    const sets = d.exercises[a as SlotId].sets.map((x) => (x.warmup ? { ...x, done: true, doneAt: T0 } : x));
    d = { ...d, exercises: { ...d.exercises, [a!]: { ...d.exercises[a as SlotId], sets } } };
    d = tickWorking(d, a!);
    expect(groupStep(d, a!)).toEqual({ next: a, rest: 'own' });
    expect(groupRestSec(d, a!)).toBe(liftRestSec(d, a!));
    expect(nextSlotAfter(d, a as never)).toBe(a);
  });
});

describe('the live snapshot names the group (supersets.md §4)', () => {
  it('each grouped lift says its group, only when the server takes it', () => {
    const d0 = liveDraft();
    const [a, b, c, e] = liftOrder(d0);
    const d = pairWithNext(pairWithNext(d0, a!, rest), c!, rest);
    const on = buildSnapshot(d, { version: 0, units: 'lb', now: T0, supersets: true })!;
    const groupOfEx = (s: typeof on, k: string) => s.exercises?.find((x) => x.exerciseId === liftExerciseId(d, k))?.group;
    expect([a, b, c, e].map((k) => groupOfEx(on, k!))).toEqual([1, 1, 2, 2]);
    const off = buildSnapshot(d, { version: 0, units: 'lb', now: T0 })!;
    expect(off.exercises?.some((x) => 'group' in x)).toBe(false);
  });

  it('an ungrouped lift has no group', () => {
    const d0 = liveDraft();
    const [a, b, c] = liftOrder(d0);
    const d = pairWithNext(d0, a!, rest);
    const on = buildSnapshot(d, { version: 0, units: 'lb', now: T0, supersets: true })!;
    const ex = on.exercises?.find((x) => x.exerciseId === liftExerciseId(d, c!));
    expect(ex && 'group' in ex).toBe(false);
    expect(b).toBeDefined();
  });
});
