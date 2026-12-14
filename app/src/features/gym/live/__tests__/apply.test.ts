/**
 * Applying voice commands (mcp-live-gym.md §4): through the draft's own functions, untrusted input
 * refused with a code and never a crash, in order, idempotent, doneAt and the rest from `at`, and a
 * weight in the other unit converted and snapped.
 */
import { toSessionInput, toggleSetDone, upgradeDraft, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import type { PlateSetup } from '../../plates';
import { skipForSession, swapTo } from '../../swap';
import { applyLiveCommands, clampAt, liftWeight, undoVoiceTicks } from '../apply';
import { buildSnapshot, findLiveSet, liveRef, LIVE_WORKING_BASE } from '../snapshot';
import { doLaterCmd, liveDraft, OTHER_SESSION, SESSION, setDone, T0, undoCmd, uuid } from '../testing';

const NOW = T0 + 30 * 60_000;
const ctx = { now: NOW };
const LEG_SET1 = { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE };
/** The plan slot a ref names (these tests tick plan lifts only). */
const rowOf = (d: GymDraft, ref: { exerciseId: string; setIndex: number }) => findLiveSet(d, ref)! as { slot: SlotId; row: number };
const setAt = (d: GymDraft, ref: { exerciseId: string; setIndex: number }) => {
  const { slot, row } = rowOf(d, ref);
  return d.exercises[slot].sets[row];
};
const refused = (refusal: string) => ({ status: 'refused', refusal });
const applied = { status: 'applied' };

describe('set_done', () => {
  it('ticks the expected set with the reps and weight, tagged as voice, doneAt = at', () => {
    const d = liveDraft();
    const at = new Date(T0 + 10 * 60_000).toISOString();
    const out = applyLiveCommands(d, [setDone(1, LEG_SET1, { reps: 9, weight: 100, at })], ctx);
    expect(out.posts).toEqual([{ clientId: uuid(1), result: applied }]);
    expect(out.ticked).toEqual([uuid(1)]);
    expect(setAt(out.draft, LEG_SET1)).toMatchObject({ done: true, reps: 9, weight: 100, doneAt: T0 + 10 * 60_000, byVoice: true });
    expect(setAt(out.draft, LEG_SET1).adjusted).toBeUndefined();
  });

  it("a weight other than the shown one is the set's own (#509): the other sets keep the lift's", () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { weight: 110 })], ctx);
    expect(setAt(out.draft, LEG_SET1)).toMatchObject({ done: true, weight: 110, adjusted: true });
    expect(setAt(out.draft, { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE + 1 }).weight).toBeUndefined();
    expect(out.draft.exercises['leg-press'].weightText).toBe('100');
  });

  it('a warm-up can be ticked too', () => {
    const ref = { exerciseId: 'leg-press', setIndex: 0 };
    const out = applyLiveCommands(liveDraft(), [setDone(1, ref, { weight: 50 })], ctx);
    expect(setAt(out.draft, ref)).toMatchObject({ done: true, warmup: true, weight: 50 });
  });

  it('the rest starts at `at`, and one already over is skipped', () => {
    const recent = new Date(NOW - 30_000).toISOString();
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: recent })], ctx);
    expect(out.draft.rest).toMatchObject({ endAt: NOW - 30_000 + 90_000, durationMs: 90_000, afterSlot: 'leg-press' });
    const old = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: new Date(NOW - 5 * 60_000).toISOString() })], ctx);
    expect(old.draft.rest).toBeNull();
  });

  it("a warm-up's rest is the warm-up's (45 s)", () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, { exerciseId: 'leg-press', setIndex: 0 }, { at: new Date(NOW - 10_000).toISOString(), weight: 50 })], ctx);
    expect(out.draft.rest?.durationMs).toBe(45_000);
  });

  it('a rest the phone started later stays', () => {
    const tapped = { endAt: NOW + 60_000, durationMs: 90_000, nextLabel: 'x' };
    const out = applyLiveCommands({ ...liveDraft(), rest: tapped }, [setDone(1, LEG_SET1, { at: new Date(NOW - 40_000).toISOString() })], ctx);
    expect(out.draft.rest).toBe(tapped);
  });

  it("a weight in the other unit is converted and snapped to the lift's grid", () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { weight: 60, unit: 'kg' })], ctx);
    // 60 kg = 132.3 lb → 130 on the 5 lb grid
    expect(setAt(out.draft, LEG_SET1).weight).toBe(130);
    expect(liftWeight(60, 'lb', 'kg', null)).toBe(27.5);
    expect(liftWeight(61, 'lb', 'lb', null)).toBe(61);
  });

  it('…or to the plates the gym has for that machine (at or below)', () => {
    const plates: PlateSetup = { family: 'leg-press', base: 100, available: [45, 25, 10], unit: 'lb', unitMismatch: false };
    // 100 kg = 220.5 lb; sled 100 + 2×(25+25+10) = 220 is the most at or below
    expect(liftWeight(100, 'kg', 'lb', plates)).toBe(220);
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { weight: 100, unit: 'kg' })], { ...ctx, platesOf: (s: SlotId) => (s === 'leg-press' ? plates : null) });
    expect(setAt(out.draft, LEG_SET1).weight).toBe(220);
  });

  it('a converted weight past 2000 is invalid', () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { weight: 1500, unit: 'kg' })], ctx);
    expect(out.posts[0].result).toEqual(refused('invalid'));
    expect(setAt(out.draft, LEG_SET1).done).toBe(false);
  });
});

describe('a weight from the other unit (QA 1 on #562)', () => {
  const KG_PLATES: PlateSetup = { family: 'leg-press', base: 20, available: [20, 10, 5, 2.5, 1.25], unit: 'kg', unitMismatch: false };
  const withLeg = (unit: 'lb' | 'kg', weightText: string): GymDraft => {
    const d = liveDraft();
    return { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], unit, weightText } } };
  };
  const platesCtx = { ...ctx, platesOf: (s: SlotId) => (s === 'leg-press' ? KG_PLATES : null) };

  it('a 50 kg plate lift for a pounds user: "110 lb" (the snapshot value, or no weight said) logs 50 kg, not 47.5', () => {
    const d = withLeg('kg', '50');
    const said = buildSnapshot(d, { version: 0, units: 'lb', now: NOW, platesOf: platesCtx.platesOf })!.exercises.find((e) => e.exerciseId === 'leg-press')!.sets.find((x) => x.setIndex === LIVE_WORKING_BASE)!.weight;
    expect(said).toBe(110);
    const out = applyLiveCommands(d, [setDone(1, LEG_SET1, { weight: said, unit: 'lb' })], platesCtx);
    expect(setAt(out.draft, LEG_SET1)).toMatchObject({ done: true, weight: 50 });
    expect(setAt(out.draft, LEG_SET1).adjusted).toBeUndefined();
  });

  it('a 135 lb lift for a kilograms user: "60 kg" (the snapshot value) logs 135 lb, not 130', () => {
    const d = withLeg('lb', '135');
    const said = buildSnapshot(d, { version: 0, units: 'kg', now: NOW })!.exercises.find((e) => e.exerciseId === 'leg-press')!.sets.find((x) => x.setIndex === LIVE_WORKING_BASE)!.weight;
    expect(said).toBe(60);
    const out = applyLiveCommands(d, [setDone(1, LEG_SET1, { weight: said, unit: 'kg' })], ctx);
    expect(setAt(out.draft, LEG_SET1)).toMatchObject({ done: true, weight: 135 });
  });

  it('a different weight snaps to the NEAREST loadable one, a tie going down', () => {
    // 115 lb = 52.2 kg: 52.5 is nearer than 50 (at or below would have given 50)
    expect(liftWeight(115, 'lb', 'kg', KG_PLATES)).toBe(52.5);
    const out = applyLiveCommands(withLeg('kg', '50'), [setDone(1, LEG_SET1, { weight: 115, unit: 'lb' })], platesCtx);
    expect(setAt(out.draft, LEG_SET1).weight).toBe(52.5);
    // The grid too: 106 lb = 48.1 kg → 47.5; 140 lb = 63.5 kg → 62.5; 64 kg = 141.1 lb → 140
    expect(liftWeight(106, 'lb', 'kg', null)).toBe(47.5);
    expect(liftWeight(140, 'lb', 'kg', null)).toBe(62.5);
    expect(liftWeight(64, 'kg', 'lb', null)).toBe(140);
    // A tie: plates of 10 lb on no sled load 20 or 40; 30 lb said in kg sits halfway, and goes down
    const tens: PlateSetup = { family: 'leg-press', base: 0, available: [10], unit: 'lb', unitMismatch: false };
    expect(liftWeight(30 * 0.45359237, 'kg', 'lb', tens)).toBe(20);
  });
});

describe('the doneAt clamp', () => {
  it("between the session's start and now", () => {
    const start = new Date(T0).toISOString();
    expect(clampAt(new Date(T0 - 60_000).toISOString(), start, NOW)).toBe(T0);
    expect(clampAt(new Date(NOW + 60_000).toISOString(), start, NOW)).toBe(NOW);
    expect(clampAt(new Date(T0 + 5_000).toISOString(), start, NOW)).toBe(T0 + 5_000);
  });

  it('applied to the set', () => {
    const early = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: new Date(T0 - 3_600_000).toISOString() })], ctx);
    expect(setAt(early.draft, LEG_SET1).doneAt).toBe(T0);
    const late = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: new Date(NOW + 3_600_000).toISOString() })], ctx);
    expect(setAt(late.draft, LEG_SET1).doneAt).toBe(NOW);
  });
});

describe('refusals, never a crash', () => {
  it('already_done: a set ticked on the phone is never counted twice', () => {
    const d0 = liveDraft();
    const { slot, row } = rowOf(d0, LEG_SET1);
    const d = { ...d0, exercises: { ...d0.exercises, [slot]: { ...d0.exercises[slot], sets: toggleSetDone(d0.exercises[slot].sets, row, T0) } } };
    const out = applyLiveCommands(d, [setDone(1, LEG_SET1)], ctx);
    expect(out.posts[0].result).toEqual(refused('already_done'));
    expect(out.draft.exercises[slot].sets[row]).toEqual(d.exercises[slot].sets[row]);
  });

  it("changed: a lift swapped or skipped since, or a set that isn't there", () => {
    const ref = liveRef(liveDraft(), 'chest-press', 0);
    expect(applyLiveCommands(swapTo(liveDraft(), 'chest-press', 'db-bench'), [setDone(1, ref)], ctx).posts[0].result).toEqual(refused('changed'));
    expect(applyLiveCommands(skipForSession(liveDraft(), 'chest-press'), [setDone(1, ref)], ctx).posts[0].result).toEqual(refused('changed'));
    expect(applyLiveCommands(liveDraft(), [setDone(1, { exerciseId: 'chest-press', setIndex: 40 })], ctx).posts[0].result).toEqual(refused('changed'));
  });

  it("not_this_session: another session's command", () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { sessionClientId: OTHER_SESSION })], ctx);
    expect(out.posts[0].result).toEqual(refused('not_this_session'));
  });

  it('invalid: a malformed command, an unknown kind, out-of-range numbers, extra keys, a library-less id', () => {
    const bad: unknown[] = [
      { ...setDone(1, LEG_SET1), reps: 51 },
      { ...setDone(2, LEG_SET1), weight: -1 },
      { ...setDone(3, LEG_SET1), weight: 2001 },
      { ...setDone(4, LEG_SET1), kind: 'delete_everything' },
      { ...setDone(5, LEG_SET1), note: 'hello' },
      { ...setDone(6, LEG_SET1), expectedSet: { exerciseId: 'nope', setIndex: 10 } },
      { ...setDone(7, LEG_SET1), expectedSet: null },
      { ...setDone(8, LEG_SET1), unit: 'stone' },
      { ...setDone(9, LEG_SET1), at: 'yesterday' },
      { ...doLaterCmd(10), reps: 8 },
      { ...undoCmd(11, uuid(1)), undoes: null },
    ];
    const out = applyLiveCommands(liveDraft(), bad, ctx);
    expect(out.posts).toHaveLength(bad.length);
    for (const p of out.posts) expect(p.result).toEqual(refused('invalid'));
    expect(out.draft.exercises).toEqual(liveDraft().exercises);
  });

  it('garbage without a clientId is skipped, and the next command still applies', () => {
    const out = applyLiveCommands(liveDraft(), [null, 42, 'x', [], { kind: 'set_done' }, { clientId: 'not-a-uuid' }, setDone(1, LEG_SET1)], ctx);
    expect(out.posts).toEqual([{ clientId: uuid(1), result: applied }]);
  });

  it('a command whose getters throw is refused, not thrown', () => {
    const evil = Object.defineProperty({ ...setDone(2, LEG_SET1) }, 'kind', { get: () => { throw new Error('boom'); }, enumerable: true });
    const out = applyLiveCommands(liveDraft(), [evil, setDone(1, LEG_SET1)], ctx);
    expect(out.posts.map((p) => p.result)).toEqual([refused('invalid'), applied]);
  });
});

describe('do_later', () => {
  it('does what Do later does for the current lift', () => {
    const out = applyLiveCommands(liveDraft(), [doLaterCmd(1)], ctx);
    expect(out.posts[0].result).toEqual(applied);
    const s = buildSnapshot(out.draft, { version: 0, units: 'lb', now: NOW })!;
    expect(s.current?.exerciseId).toBe('chest-press');
    expect(s.queue[s.queue.length - 1].exerciseId).toBe('leg-press');
  });
});

describe('undo', () => {
  it('unticks the set the named command ticked, while it is unchanged', () => {
    const d = liveDraft();
    const out = applyLiveCommands(d, [setDone(1, LEG_SET1, { weight: 110 }), undoCmd(2, uuid(1))], ctx);
    expect(out.posts.map((p) => p.result)).toEqual([applied, applied]);
    expect(setAt(out.draft, LEG_SET1)).toEqual(setAt(d, LEG_SET1));
    expect(out.ticked).toEqual([]);
  });

  it('in a later poll too', () => {
    const first = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1)], ctx);
    const second = applyLiveCommands(first.draft, [undoCmd(2, uuid(1))], ctx);
    expect(second.posts[0].result).toEqual(applied);
    expect(setAt(second.draft, LEG_SET1).done).toBe(false);
    expect(setAt(second.draft, LEG_SET1).byVoice).toBeUndefined();
  });

  it('changed: the set was edited since, or the command ticked nothing', () => {
    const first = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1)], ctx);
    const { slot, row } = rowOf(first.draft, LEG_SET1);
    const edited = { ...first.draft, exercises: { ...first.draft.exercises, [slot]: { ...first.draft.exercises[slot], sets: first.draft.exercises[slot].sets.map((s, i) => (i === row ? { ...s, reps: 12 } : s)) } } };
    expect(applyLiveCommands(edited, [undoCmd(2, uuid(1))], ctx).posts[0].result).toEqual(refused('changed'));
    expect(applyLiveCommands(liveDraft(), [undoCmd(2, uuid(1))], ctx).posts[0].result).toEqual(refused('changed'));
  });

  it("after the phone's own Undo: applied with nothing to do; ticked again since: changed", () => {
    const first = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1)], ctx);
    const local = undoVoiceTicks(first.draft, [uuid(1)]);
    expect(setAt(local, LEG_SET1).done).toBe(false);
    expect(applyLiveCommands(local, [undoCmd(2, uuid(1))], ctx).posts[0].result).toEqual(applied);
    const { slot, row } = rowOf(local, LEG_SET1);
    const retapped = { ...local, exercises: { ...local.exercises, [slot]: { ...local.exercises[slot], sets: toggleSetDone(local.exercises[slot].sets, row, NOW) } } };
    expect(applyLiveCommands(retapped, [undoCmd(3, uuid(1))], ctx).posts[0].result).toEqual(refused('changed'));
  });
});

describe("the toast's Undo and the rest (QA 1 on #562)", () => {
  const recent = () => new Date(NOW - 20_000).toISOString();
  it('ends the rest those sets started', () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: recent() })], ctx);
    expect(out.draft.rest).not.toBeNull();
    expect(out.draft.live?.ticks?.[uuid(1)].restEndAt).toBe(out.draft.rest!.endAt);
    const undone = undoVoiceTicks(out.draft, [uuid(1)]);
    expect(undone.rest).toBeNull();
    expect(setAt(undone, LEG_SET1).done).toBe(false);
  });

  it('keeps a rest changed since (+30 s) or started by a tap since', () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: recent() })], ctx);
    const r = out.draft.rest!;
    const extended = { ...out.draft, rest: { ...r, endAt: r.endAt + 30_000, durationMs: r.durationMs + 30_000 } };
    expect(undoVoiceTicks(extended, [uuid(1)]).rest).toBe(extended.rest);
    const tapped = { ...out.draft, rest: { endAt: NOW + 90_000, durationMs: 90_000, nextLabel: 'x' } };
    expect(undoVoiceTicks(tapped, [uuid(1)]).rest).toBe(tapped.rest);
  });

  it('a set whose rest was already over: no rest to end', () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1, { at: new Date(NOW - 10 * 60_000).toISOString() })], ctx);
    expect(out.draft.live?.ticks?.[uuid(1)].restEndAt).toBeUndefined();
    expect(undoVoiceTicks(out.draft, [uuid(1)]).rest).toBeNull();
  });
});

describe('order and idempotence', () => {
  it('applies in order: "done" twice ticks set 1 then set 2', () => {
    const set2 = { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE + 1 };
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1), setDone(2, set2, { reps: 7 })], ctx);
    expect(out.ticked).toEqual([uuid(1), uuid(2)]);
    expect(setAt(out.draft, LEG_SET1).done).toBe(true);
    expect(setAt(out.draft, set2)).toMatchObject({ done: true, reps: 7 });
  });

  it('re-polling an applied command changes nothing and posts the same result', () => {
    const cmds = [setDone(1, LEG_SET1), setDone(2, { exerciseId: 'leg-press', setIndex: 70 })];
    const first = applyLiveCommands(liveDraft(), cmds, ctx);
    const again = applyLiveCommands(first.draft, cmds, { now: NOW + 60_000 });
    expect(again.draft.exercises).toEqual(first.draft.exercises);
    expect(again.posts).toEqual(first.posts);
    expect(again.ticked).toEqual([]);
  });

  it('survives a restart: the results are kept in the stored draft', () => {
    const first = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1)], ctx);
    const restored = upgradeDraft(JSON.parse(JSON.stringify(first.draft)))!;
    expect(restored.live?.results?.[uuid(1)]).toEqual(applied);
    const again = applyLiveCommands(restored, [setDone(1, LEG_SET1)], ctx);
    expect(again.draft.exercises).toEqual(restored.exercises);
    // An undo after the restart still finds the tick
    expect(applyLiveCommands(restored, [undoCmd(2, uuid(1))], ctx).posts[0].result).toEqual(applied);
  });
});

describe('the tag is device-only', () => {
  it('the saved session carries no voice tag and no live state', () => {
    const out = applyLiveCommands(liveDraft(), [setDone(1, LEG_SET1)], ctx);
    expect(out.draft.live).toBeDefined();
    const saved = toSessionInput(out.draft, NOW);
    const text = JSON.stringify(saved);
    expect(text).not.toMatch(/byVoice|live|ticks|results/);
    expect(saved.sets.find((s) => s.exerciseId === 'leg-press' && !s.warmup && s.done)).toBeDefined();
  });

  it('a stored draft keeps a good live state and drops a bad one, never the draft', () => {
    const d = liveDraft();
    expect(upgradeDraft({ ...d, live: 'nonsense' })?.live).toBeUndefined();
    const mixed = upgradeDraft({ ...d, live: { version: -1, held: 'yes', results: { a: { status: 'applied' }, b: { status: 'refused', refusal: 'nope' } }, ticks: { x: { slot: 'nowhere' } } } })!;
    expect(mixed.live).toEqual({ results: { a: { status: 'applied' } }, ticks: {} });
    const set = { ...d.exercises['leg-press'].sets[0], byVoice: 'yes' };
    const cleaned = upgradeDraft({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], sets: [set] } } })!;
    expect(cleaned.exercises['leg-press'].sets[0].byVoice).toBeUndefined();
    expect(SESSION).toBe(cleaned.clientId);
  });
});
