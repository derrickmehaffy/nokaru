/**
 * Live keys (mcp-live-gym.md §2 as #554 words it: warm-ups 0…8, working set n at 9 + n).
 *
 * Security on #554: after a snapshot, a warm-up coming or going (the ramp with a weight change, the
 * warm-up menu's Remove or Make it a working set) must never make a command made against the OLD
 * snapshot tick a different set: it ticks the same set, or it's refused. Checked for every key of
 * the old snapshot, the warm-ups' and the working sets', against the draft just after the edit and
 * after it was republished.
 *
 * QA 3 on #554: never a colliding key or one of 60 or more; a lift that can't be keyed is left out.
 */
import { LiveSnapshot } from '@nokaru/shared';

import { changeGym, removeWarmup, reselect, setWeight, warmupToWorking, type DraftSet, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { swapTo } from '../../swap';
import { syncWarmups } from '../../warmupSync';
import { applyLiveCommands } from '../apply';
import { buildSnapshot, LIVE_KEY_LIMIT, stampLiveKeys } from '../snapshot';
import { bigBox, liveDraft, setDone, T0 } from '../testing';

const NOW = T0 + 30 * 60_000;
const LEG: SlotId = 'leg-press';
type Marked = DraftSet & { mark?: string };

/** Each leg press row gets a mark that edits carry along (they spread the row), as an identity. */
function marked(d: GymDraft): GymDraft {
  const x = d.exercises[LEG];
  return { ...d, exercises: { ...d.exercises, [LEG]: { ...x, sets: x.sets.map((s, i) => ({ ...s, mark: `row${i}` }) as Marked) } } };
}
const withWeight = (d: GymDraft, w: string) => syncWarmups({ ...d, exercises: { ...d.exercises, [LEG]: { ...d.exercises[LEG], weightText: w } } }, { mode: 'auto' });
const warmRows = (d: GymDraft) => d.exercises[LEG].sets.flatMap((s, i) => (s.warmup ? [i] : []));
const snap = (d: GymDraft) => buildSnapshot(d, { version: 0, units: 'lb', now: T0 })!;

/**
 * For every leg press key in `before`'s snapshot: a set_done for it, applied to `after`, either is
 * refused or ticks the row that had that key in `before` (same mark).
 */
function expectSameOrRefused(before: GymDraft, after: GymDraft) {
  const old = snap(before);
  const keyed = new Map(before.exercises[LEG].sets.map((s) => [s.liveKey!, (s as Marked).mark]));
  const keys = old.exercises.find((e) => e.exerciseId === LEG)!.sets.map((s) => s.setIndex);
  expect(keys.length).toBeGreaterThan(0);
  let ticked = 0;
  for (const draft of [after, stampLiveKeys(after)]) {
    for (const key of keys) {
      const out = applyLiveCommands(draft, [setDone(1, { exerciseId: LEG, setIndex: key }, { weight: 0 })], { now: NOW });
      const newly = out.draft.exercises[LEG].sets.filter((s, i) => s.done && !draft.exercises[LEG].sets[i]?.done) as Marked[];
      if (out.posts[0].result.status === 'refused') {
        expect(newly).toHaveLength(0);
        continue;
      }
      expect(newly).toHaveLength(1);
      expect(newly[0].mark).toBe(keyed.get(key));
      ticked++;
    }
  }
  return ticked;
}

describe("Security on #554: a warm-up change never retargets an old snapshot's command", () => {
  it('the ramp comes with a heavier weight', () => {
    const before = marked(liveDraft({ weight: { [LEG]: '20' } }));
    const after = withWeight(before, '200');
    expect(warmRows(after).length).toBeGreaterThan(warmRows(before).length);
    expect(expectSameOrRefused(before, after)).toBeGreaterThan(0);
  });

  it('the ramp goes with a lighter weight', () => {
    const before = marked(stampLiveKeys(withWeight(liveDraft(), '200')));
    const after = withWeight(before, '20');
    expect(warmRows(after).length).toBeLessThan(warmRows(before).length);
    expect(expectSameOrRefused(before, after)).toBeGreaterThan(0);
  });

  it('a ramp that went and came back gets a new key: the old one is refused', () => {
    const heavy = stampLiveKeys(withWeight(liveDraft(), '200'));
    const rampKey = heavy.exercises[LEG].sets.find((s) => s.warmup && s.step === 2)!.liveKey!;
    const back = stampLiveKeys(withWeight(stampLiveKeys(withWeight(heavy, '20')), '200'));
    const ramp = back.exercises[LEG].sets.find((s) => s.warmup && s.step === 2)!;
    expect(ramp.liveKey).not.toBe(rampKey);
    const out = applyLiveCommands(back, [setDone(1, { exerciseId: LEG, setIndex: rampKey }, { weight: 0 })], { now: NOW });
    expect(out.posts[0].result).toEqual({ status: 'refused', refusal: 'changed' });
  });

  it.each([0, 1])("the warm-up menu's Remove (warm-up %i)", (k) => {
    const before = marked(stampLiveKeys(withWeight(liveDraft(), '200')));
    const at = warmRows(before)[k];
    const after = { ...before, exercises: { ...before.exercises, [LEG]: removeWarmup(before.exercises[LEG], at) } };
    expect(expectSameOrRefused(before, after)).toBeGreaterThan(0);
  });

  it.each([0, 1])("the warm-up menu's Make it a working set (warm-up %i): the working sets renumber, their keys don't", (k) => {
    const before = marked(stampLiveKeys(withWeight(liveDraft(), '200')));
    const at = warmRows(before)[k];
    const x = before.exercises[LEG];
    const after = { ...before, exercises: { ...before.exercises, [LEG]: warmupToWorking(x, at, setWeight(x, at)) } };
    // Set 1 is now the old warm-up: its number moved, its key didn't
    const made = after.exercises[LEG].sets.find((s) => (s as Marked).mark === `row${at}`)!;
    expect(made).toMatchObject({ warmup: false, setIndex: 1, liveKey: x.sets[at].liveKey });
    expect(expectSameOrRefused(before, after)).toBe(2 * x.sets.length);
  });
});

describe('QA 3 on #554: keys stay unique and under 60', () => {
  const keysOf = (d: GymDraft, slot: SlotId) => d.exercises[slot].sets.map((s) => s.liveKey).filter((k): k is number => k !== undefined);
  const withSets = (sets: DraftSet[]): GymDraft => {
    const d = liveDraft();
    // A lift never published before: no key given yet
    return { ...d, live: undefined, exercises: { ...d.exercises, [LEG]: { ...d.exercises[LEG], sets } } };
  };

  it('10 warm-ups: nine keyed 0…8, the 10th none, and the lift is left out; the rest still publishes', () => {
    const sets: DraftSet[] = [
      ...Array.from({ length: 10 }, () => ({ setIndex: 0, warmup: true, reps: 8, done: false })),
      { setIndex: 1, warmup: false, reps: 10, done: false },
    ];
    const d = stampLiveKeys(withSets(sets));
    const keys = keysOf(d, LEG);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k < LIVE_KEY_LIMIT)).toBe(true);
    expect(keys.filter((k) => k <= 8).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const s = snap(d);
    expect(LiveSnapshot.safeParse(s).success).toBe(true);
    expect(s.exercises.map((e) => e.exerciseId)).not.toContain(LEG);
    expect(s.queue.some((r) => r.exerciseId === LEG)).toBe(false);
    expect(s.current?.exerciseId).toBe('chest-press');
  });

  it('51 working sets: 9 + n up to 59, the 51st none, and the lift is left out', () => {
    const sets: DraftSet[] = Array.from({ length: 51 }, (_, i) => ({ setIndex: i + 1, warmup: false, reps: 10, done: false }));
    const d = stampLiveKeys(withSets(sets));
    const keys = keysOf(d, LEG);
    expect(keys).toEqual(Array.from({ length: 50 }, (_, i) => 10 + i));
    expect(d.exercises[LEG].sets[50].liveKey).toBeUndefined();
    const s = snap(d);
    expect(LiveSnapshot.safeParse(s).success).toBe(true);
    expect(s.exercises.map((e) => e.exerciseId)).not.toContain(LEG);
    for (const e of s.exercises) {
      const ks = e.sets.map((x) => x.setIndex);
      expect(new Set(ks).size).toBe(ks.length);
      expect(ks.every((k) => k < LIVE_KEY_LIMIT)).toBe(true);
    }
  });

  it('a re-pick and a re-pick back give the lift fresh rows with new working keys: an old command is refused (QA 1 on #562)', () => {
    const d = liveDraft();
    const CHEST: SlotId = 'chest-press';
    const old = d.exercises[CHEST].sets.map((s) => s.liveKey);
    // The machine busy: the slot re-picks a swap with fresh rows (reselect); then the gym is picked
    // again with the machine free, and the slot re-picks it, fresh rows again (changeGym)
    const swapped = stampLiveKeys(reselect({ ...d, busy: [CHEST] }));
    expect(swapped.exercises[CHEST].exercise).not.toBe(CHEST);
    const lastUsed = Object.fromEntries(Object.keys(d.exercises).map((s) => [s, s])) as Record<SlotId, string>;
    const back = stampLiveKeys(changeGym(swapped, { gym: bigBox(), lastUsed, last: {} }));
    expect(back.exercises[CHEST].exercise).toBe(CHEST);
    // A swap keeps its rows (swap.ts swapTo), and so their keys: that's the same set
    expect(stampLiveKeys(swapTo(swapTo(d, CHEST, 'db-bench'), CHEST, CHEST)).exercises[CHEST].sets.map((s) => s.liveKey)).toEqual(old);
    const fresh = back.exercises[CHEST].sets.map((s) => s.liveKey!);
    expect(fresh.length).toBeGreaterThan(0);
    for (const k of fresh) expect(old).not.toContain(k);
    const out = applyLiveCommands(back, [setDone(1, { exerciseId: CHEST, setIndex: old[0]! }, { weight: 0 })], { now: NOW });
    expect(out.posts[0].result).toEqual({ status: 'refused', refusal: 'changed' });
  });

  it('a key is never given twice, even after its row is gone', () => {
    const d = stampLiveKeys(withWeight(liveDraft(), '200'));
    const used = new Set(d.live!.used![LEG]);
    const again = stampLiveKeys(withWeight(stampLiveKeys(withWeight(d, '20')), '200'));
    const fresh = again.exercises[LEG].sets.find((s) => s.warmup && s.step === 2)!.liveKey!;
    expect(used.has(fresh)).toBe(false);
  });
});
