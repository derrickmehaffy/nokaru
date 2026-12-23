/**
 * mcp-voice-control.md §13 (#950): voice rates a done working set with `rate_set`, and the snapshot lists
 * it in `accepts` only with app-config `liveRateSet`. Synthetic data.
 */
import type { LiveCommand } from '@nokaru/shared';

import type { GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { applyLiveCommands } from '../apply';
import { buildSnapshot, findLiveSet, LIVE_WORKING_BASE } from '../snapshot';
import { liveDraft, SESSION, setDone, T0, uuid } from '../testing';

const NOW = T0 + 30 * 60_000;
const ctx = { now: NOW };
const LEG_SET1 = { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE };
const LEG_SET2 = { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE + 1 };
const rate = (n: number, ref: { exerciseId: string; setIndex: number }, o: Partial<LiveCommand> = {}): LiveCommand => ({
  clientId: uuid(n),
  sessionClientId: SESSION,
  kind: 'rate_set',
  expectedSet: ref,
  reps: null,
  weight: null,
  unit: null,
  undoes: null,
  at: new Date(T0 + 12 * 60_000).toISOString(),
  ...o,
});
const setAt = (d: GymDraft, ref: { exerciseId: string; setIndex: number }) => {
  const { slot, row } = findLiveSet(d, ref)! as { slot: SlotId; row: number };
  return d.exercises[slot].sets[row]!;
};
const done = () => applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1)], ctx).draft;

it('rates a done working set: effort and tag replace its own; null clears; absent keeps', () => {
  let out = applyLiveCommands(done(), [rate(2, LEG_SET1, { effort: 'hard' })], ctx);
  expect(out.posts).toEqual([{ clientId: uuid(2), result: { status: 'applied' } }]);
  expect(setAt(out.draft, LEG_SET1)).toMatchObject({ done: true, effort: 'hard' });
  out = applyLiveCommands(out.draft, [rate(3, LEG_SET1, { tag: 'failure' })], ctx);
  expect(setAt(out.draft, LEG_SET1)).toMatchObject({ effort: 'hard', tag: 'failure' });
  out = applyLiveCommands(out.draft, [rate(4, LEG_SET1, { effort: null })], ctx);
  expect(setAt(out.draft, LEG_SET1)).not.toHaveProperty('effort');
  expect(setAt(out.draft, LEG_SET1).tag).toBe('failure');
  // Nothing else on the set changes
  expect(setAt(out.draft, LEG_SET1)).toMatchObject({ done: true, reps: 8, byVoice: true });
});

it('refused: an undone set or a warm-up is invalid; a set not in the session is changed', () => {
  const d = done();
  expect(applyLiveCommands(d, [rate(2, LEG_SET2, { effort: 'easy' })], ctx).posts[0]!.result).toEqual({ status: 'refused', refusal: 'invalid' });
  expect(applyLiveCommands(d, [rate(3, { exerciseId: 'leg-press', setIndex: 0 }, { effort: 'easy' })], ctx).posts[0]!.result.status).toBe('refused');
  expect(applyLiveCommands(d, [rate(4, { exerciseId: 'not-a-lift', setIndex: LIVE_WORKING_BASE }, { effort: 'easy' })], ctx).posts[0]!.result.status).toBe('refused');
});

it('the snapshot lists rate_set only with liveRateSet (with voice control)', () => {
  const base = { version: 0, units: 'lb' as const, now: T0, voiceControl: true };
  expect(buildSnapshot(liveDraft(), { ...base, rateSet: true })!.accepts).toContain('rate_set');
  expect(buildSnapshot(liveDraft(), base)!.accepts).not.toContain('rate_set');
});
