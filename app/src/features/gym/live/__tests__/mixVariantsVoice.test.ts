/**
 * Mixed variants and voice (owner feedback 2026-12-16): log_set logs to the slot's current variant,
 * the one the card shows for the set (the last used), and keeps the weight said.
 */
import { carryVariantToNext, chooseVariant, tickSet, toSessionInput, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { applyLiveCommands } from '../apply';
import { buildSnapshot, findLiveSet, LIVE_WORKING_BASE } from '../snapshot';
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
  const out = applyLiveCommands(d, [setDone(1, ref2, { weight: 35 })], { now: NOW, variants: true });
  const { row: r2 } = findLiveSet(out.draft, ref2)! as { slot: SlotId; row: number };
  const s2 = out.draft.exercises[SLOT].sets[r2];
  expect(s2).toMatchObject({ done: true, byVoice: true, variant: 'goblet-squat', weight: 35 });
  const saved = toSessionInput(out.draft, NOW).sets.filter((s) => s.exerciseId === SLOT && s.done && !s.warmup);
  expect(saved.map((s) => s.swapId)).toEqual(['goblet-squat', 'goblet-squat']);
});

it('with no variant used, voice logs as the slot exercise, as before', () => {
  const d = liveDraft();
  const ref1 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE };
  const out = applyLiveCommands(d, [setDone(1, ref1, { weight: 100 })], { now: NOW, variants: true });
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
  const out = applyLiveCommands(d, [setDone(1, ref2, { weight: 35 })], { now: NOW, variants: true });
  expect(out.draft.exercises[SLOT].sets[r2]).toMatchObject({ done: true, variant: 'goblet-squat' });
});

// QA 1 on #817: what voice says must be what log_set saves. The snapshot names (variant) and weighs the
// set as the card shows it (mcp-live-gym.md §2 `variant`, server #819).
describe('the snapshot names and weighs the variant the card shows', () => {
  const snap = (d: GymDraft) => buildSnapshot(d, { version: 0, units: 'lb', now: NOW, variants: true })!;
  /** Set 1 done (by tap) as goblet squat at 30; `carry`: the next set took it, as after a tap. */
  const afterGoblet = (carry: boolean): GymDraft => {
    const d = liveDraft();
    const { row: r1 } = findLiveSet(d, { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE })! as { slot: SlotId; row: number };
    let x = chooseVariant(d.exercises[SLOT], r1, 'goblet-squat');
    x = { ...x, sets: tickSet(x.sets, r1, T0 + 60_000, 30) };
    // Warm-ups done, so the next working set is current
    x = { ...x, sets: x.sets.map((o) => (o.warmup ? { ...o, done: true } : o)) };
    return { ...d, exercises: { ...d.exercises, [SLOT]: carry ? carryVariantToNext(x) : x } };
  };

  it.each([
    ['carried to the next set', true],
    ['a set with no variant of its own', false],
  ])('%s: current is goblet squat at 30, keyed on the slot; saying it logs goblet squat at 30', (_n, carry) => {
    const base = afterGoblet(carry);
    const d = { ...base, exercises: { ...base.exercises, [SLOT]: { ...base.exercises[SLOT], weightText: '100' } } };
    const s = snap(d);
    expect(s.current).toMatchObject({ exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1, variant: 'goblet-squat', weight: 30 });
    expect(s.exercises.find((e) => e.exerciseId === SLOT)).toMatchObject({ variant: 'goblet-squat' });
    // The weight voice says (the snapshot's) is logged as goblet squat, not the lift's 100
    const ref2 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1 };
    const out = applyLiveCommands(d, [setDone(1, ref2, { weight: s.current!.weight })], { now: NOW, variants: true });
    const { row: r2 } = findLiveSet(out.draft, ref2)! as { slot: SlotId; row: number };
    expect(out.draft.exercises[SLOT].sets[r2]).toMatchObject({ done: true, variant: 'goblet-squat', weight: 30 });
  });

  it('no variant used: no variant in the snapshot (an older server would refuse none of it)', () => {
    const s = snap(liveDraft());
    expect(s.current).not.toHaveProperty('variant');
    for (const e of s.exercises) expect(e).not.toHaveProperty('variant');
    if (s.next) expect(s.next).not.toHaveProperty('variant');
  });

  it("back to the lift's own exercise: no variant", () => {
    const d = afterGoblet(true);
    const ref2 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1 };
    const { row: r2 } = findLiveSet(d, ref2)! as { slot: SlotId; row: number };
    const back = { ...d, exercises: { ...d.exercises, [SLOT]: chooseVariant(d.exercises[SLOT], r2, SLOT) } };
    expect(snap(back).current).not.toHaveProperty('variant');
  });
});

// A server without #819 (app-config `liveVariant` absent): no `variant` sent, and voice says and logs
// the lift at the lift's weight, never a carried variant's (QA 1 on #817, QA 3 on #819).
describe('a server that does not take variant', () => {
  it("the snapshot names the lift at its own weight; saying it logs the lift, not goblet squat", () => {
    const d0 = liveDraft();
    const { row: r1 } = findLiveSet(d0, { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE })! as { slot: SlotId; row: number };
    let x = chooseVariant(d0.exercises[SLOT], r1, 'goblet-squat');
    x = { ...x, sets: tickSet(x.sets, r1, T0 + 60_000, 30).map((o) => (o.warmup ? { ...o, done: true } : o)), weightText: '100' };
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, [SLOT]: carryVariantToNext(x) } };
    const s = buildSnapshot(d, { version: 0, units: 'lb', now: NOW })!;
    expect(s.current).toMatchObject({ exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1, weight: 100 });
    expect(s.current).not.toHaveProperty('variant');
    for (const e of s.exercises) expect(e).not.toHaveProperty('variant');
    const ref2 = { exerciseId: SLOT, setIndex: LIVE_WORKING_BASE + 1 };
    const out = applyLiveCommands(d, [setDone(1, ref2, { weight: s.current!.weight })], { now: NOW });
    const { row: r2 } = findLiveSet(out.draft, ref2)! as { slot: SlotId; row: number };
    const set2 = out.draft.exercises[SLOT].sets[r2];
    expect(set2).toMatchObject({ done: true, weight: 100 });
    expect(set2.variant).toBeUndefined();
  });
});
