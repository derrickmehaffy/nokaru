/**
 * Rating a set by voice, the shared shapes (docs/contracts/mcp-voice-control.md §13): the `rate_set`
 * command (strict: the set, effort and/or tag, absent or null, never reps or a weight); effort and
 * tag only on rate_set; the snapshot's done-set ratings; `accepts` takes `rate_set` without
 * LIVE_ACCEPTS claiming it for every build.
 */
import { randomUUID } from 'node:crypto';

import { LIVE_ACCEPTS, LIVE_ACCEPT_KINDS, LiveCommand, LiveSnapshot } from '../../src/shared/gym/live';

const base = (over: Record<string, unknown>) => ({
  clientId: randomUUID(),
  sessionClientId: randomUUID(),
  kind: 'rate_set',
  expectedSet: { exerciseId: 'leg-press', setIndex: 1 },
  reps: null,
  weight: null,
  unit: null,
  undoes: null,
  at: '2026-12-20T10:00:00.000Z',
  ...over,
});

describe('the rate_set command', () => {
  it('takes effort, tag or both, each a value or null', () => {
    for (const over of [{ effort: 'hard' }, { tag: 'drop' }, { effort: 'easy', tag: 'failure' }, { effort: null }, { tag: null }, { effort: null, tag: 'drop' }]) {
      expect([over, LiveCommand.safeParse(base(over)).success]).toEqual([over, true]);
    }
  });

  it('is refused without the set, with neither field, with reps or a weight, or with values off the lists', () => {
    for (const over of [{ effort: 'hard', expectedSet: null }, {}, { effort: 'hard', reps: 8 }, { effort: 'hard', weight: 60, unit: 'lb' }, { effort: 'brutal' }, { tag: 'superset' }, { effort: 'hard', weightOf: randomUUID() }]) {
      expect([over, LiveCommand.safeParse(base(over)).success]).toEqual([over, false]);
    }
  });

  it('effort and tag go with rate_set only', () => {
    const setDone = base({ kind: 'set_done', reps: 8, weight: 60, unit: 'lb' });
    expect(LiveCommand.safeParse(setDone).success).toBe(true);
    expect(LiveCommand.safeParse({ ...setDone, effort: 'hard' }).success).toBe(false);
    expect(LiveCommand.safeParse(base({ kind: 'do_later', expectedSet: null, tag: 'drop' })).success).toBe(false);
  });
});

describe('the snapshot', () => {
  const snapshot = {
    sessionClientId: randomUUID(),
    openedAt: '2026-12-20T09:40:00.000Z',
    version: 0,
    units: 'lb',
    current: null,
    next: null,
    restEndsAt: null,
    queue: [],
    exercises: [{ exerciseId: 'leg-press', sets: [{ setIndex: 1, warmup: false, reps: 8, weight: 60, done: true, effort: 'hard', tag: 'drop' }] }],
  };

  it('a done set may carry its rating (§13 read-back); strict otherwise', () => {
    expect(LiveSnapshot.safeParse(snapshot).success).toBe(true);
    const odd = { ...snapshot, exercises: [{ exerciseId: 'leg-press', sets: [{ ...snapshot.exercises[0].sets[0], effort: 'brutal' }] }] };
    expect(LiveSnapshot.safeParse(odd).success).toBe(false);
    const extra = { ...snapshot, exercises: [{ exerciseId: 'leg-press', sets: [{ ...snapshot.exercises[0].sets[0], note: 'x' }] }] };
    expect(LiveSnapshot.safeParse(extra).success).toBe(false);
  });

  it('accepts may list rate_set, but LIVE_ACCEPTS (what a build spreads) doesn’t include it', () => {
    expect(LiveSnapshot.safeParse({ ...snapshot, accepts: ['finish', 'rate_set'] }).success).toBe(true);
    expect(LIVE_ACCEPT_KINDS).toContain('rate_set');
    expect(LIVE_ACCEPTS as readonly string[]).not.toContain('rate_set');
  });
});
