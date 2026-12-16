/**
 * Mixed variants and voice (owner feedback 2026-12-16): log_set logs to the slot's current variant,
 * the one the card shows for the set (the last used), and keeps the weight said.
 */
import { carryVariantToNext, chooseVariant, tickSet, toSessionInput, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { applyLiveCommands } from '../apply';
import { findLiveSet, LIVE_WORKING_BASE } from '../snapshot';
import { liveDraft, setDone, T0 } from '../testing';

const NOW = T0 + 30 * 60_000;
const SLOT: SlotId = 'leg-press';

it('a voice log_set after a set done as goblet squat logs as goblet squat, and the count stays the slot', () => {
  let d: GymDraft = liveDraft();
  const ref1 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE };
  const { row: r1 } = findLiveSet(d, ref1)! as { slot: SlotId; row: number };
  // Set 1 done (by tap) as goblet squat
  let x = chooseVariant(d.exercises[SLOT], r1, 'goblet-squat');
  x = { ...x, sets: tickSet(x.sets, r1, T0 + 60_000, 30) };
  d = { ...d, exercises: { ...d.exercises, [SLOT]: carryVariantToNext(x) } };
  // Set 2 by voice
  const ref2 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1 };
  const out = applyLiveCommands(d, [setDone(1, ref2, { weight: 35 })], { now: NOW });
  const { row: r2 } = findLiveSet(out.draft, ref2)! as { slot: SlotId; row: number };
  const s2 = out.draft.exercises[SLOT].sets[r2];
  expect(s2).toMatchObject({ done: true, byVoice: true, variant: 'goblet-squat', weight: 35 });
  const saved = toSessionInput(out.draft, NOW).sets.filter((s) => s.exerciseId === SLOT && s.done && !s.warmup);
  expect(saved.map((s) => s.swapId)).toEqual(['goblet-squat', 'goblet-squat']);
});

it('with no variant used, voice logs as the slot exercise, as before', () => {
  const d = liveDraft();
  const ref1 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE };
  const out = applyLiveCommands(d, [setDone(1, ref1, { weight: 100 })], { now: NOW });
  const { row } = findLiveSet(out.draft, ref1)! as { slot: SlotId; row: number };
  expect(out.draft.exercises[SLOT].sets[row].variant).toBeUndefined();
});

it('a set with no variant of its own (added with "+ set" after a lying set) is logged by voice as the last variant used', () => {
  let d: GymDraft = liveDraft();
  const ref1 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE };
  const { row: r1 } = findLiveSet(d, ref1)! as { slot: SlotId; row: number };
  // Set 1 done as goblet squat, with no carry to the next (as a set added after it)
  let x = chooseVariant(d.exercises[SLOT], r1, 'goblet-squat');
  x = { ...x, sets: tickSet(x.sets, r1, T0 + 60_000, 30) };
  d = { ...d, exercises: { ...d.exercises, [SLOT]: x } };
  const ref2 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1 };
  const { row: r2 } = findLiveSet(d, ref2)! as { slot: SlotId; row: number };
  expect(d.exercises[SLOT].sets[r2].variant).toBeUndefined();
  const out = applyLiveCommands(d, [setDone(1, ref2, { weight: 35 })], { now: NOW });
  expect(out.draft.exercises[SLOT].sets[r2]).toMatchObject({ done: true, variant: 'goblet-squat' });
});
