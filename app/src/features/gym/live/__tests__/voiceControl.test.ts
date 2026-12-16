/**
 * Voice control part 2 on the phone (docs/contracts/mcp-voice-control.md §10, App): each new kind
 * applied through the same draft functions as a tap, refused when it doesn't fit, never crashing;
 * the undos of a skip and an add; `finish` after the commands before it; the snapshot's `accepts`
 * and added lifts.
 */
import { LiveSnapshot, PRESETS, SLOTS } from '@nokaru/shared';

import { activeSlot, addLift, addWorkingSet, creditRunningCardio, startNow, setWeight, setsLeft, skipAddedLift, toggleSetDone, upgradeDraft, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { safetiesGated } from '../../liftPicker';
import { applyLiveCommands, changedByVoice, currentLift, undoVoiceSkips, voiceSkippedLeft } from '../apply';
import { buildSnapshot, liftOf, liveQueue, stampLiveKeys } from '../snapshot';
import { addLiftCmd, doLaterCmd, finishCmd, liveDraft, setDone, setWeightCmd, skipCmd, T0, undoCmd, uuid } from '../testing';

const NOW = T0 + 30 * 60_000;
const ctx = { now: NOW, canAddLift: true };
const applied = { status: 'applied' };
const refused = (refusal: string) => ({ status: 'refused', refusal });
const resultOf = (out: ReturnType<typeof applyLiveCommands>, n: number) => out.posts.find((p) => p.clientId === uuid(n))?.result;

/** Every set of every lift ticked (nothing left), keys stamped. */
function allDone(d: GymDraft): GymDraft {
  const exercises = { ...d.exercises };
  for (const slot of SLOTS as readonly SlotId[]) {
    let sets = exercises[slot].sets;
    sets.forEach((s, i) => {
      if (!s.done) sets = toggleSetDone(sets, i, T0 + 60_000);
    });
    exercises[slot] = { ...exercises[slot], sets };
  }
  const added = (d.added ?? []).map((a) => {
    let sets = a.sets;
    sets.forEach((s, i) => {
      if (!s.done) sets = toggleSetDone(sets, i, T0 + 60_000);
    });
    return { ...a, sets };
  });
  return { ...d, exercises, ...(added.length ? { added } : {}) };
}

/** The draft with an added lift (as "Add a lift"), its rows keyed as once published. */
const withAdded = (d: GymDraft, id: string) => stampLiveKeys(addLift(d, id));

/** The plan's lifts all done, so the added lift is the current one. */
const addedUp = (id: string) => withAdded(allDone(liveDraft()), id);

describe('a set past the plan’s sets (owner feedback 2026-12-16)', () => {
  it('a 4th set added on the phone is in the snapshot, and a voice log_set ticks it', () => {
    const d0 = liveDraft();
    let lp = d0.exercises['leg-press'];
    // Ticked up to the plan's sets, then two more added (Add a set past the plan's)
    lp = { ...lp, sets: lp.sets.map((x) => ({ ...x, done: true, doneAt: T0 + 60_000 })) };
    lp = addWorkingSet(addWorkingSet(lp, 10), 10);
    const d = stampLiveKeys({ ...d0, exercises: { ...d0.exercises, 'leg-press': lp } });
    const snap = buildSnapshot(d, { version: 1, units: 'lb', now: NOW, voiceControl: true })!;
    const rows = snap.exercises.find((x) => x.exerciseId === 'leg-press')!.sets.filter((x) => !x.warmup);
    expect(rows.length).toBe(lp.sets.filter((x) => !x.warmup).length);
    // The first extra set, not done, is in the queue; voice logs it
    const extra = rows.find((x) => !x.done)!;
    expect(snap.queue).toContainEqual({ exerciseId: 'leg-press', setIndex: extra.setIndex });
    const out = applyLiveCommands(d, [setDone(1, { exerciseId: 'leg-press', setIndex: extra.setIndex })], ctx);
    expect(resultOf(out, 1)).toEqual(applied);
    const after = out.draft.exercises['leg-press'].sets.filter((x) => !x.warmup);
    expect(after.filter((x) => x.done)).toHaveLength(after.length - 1);
  });
});

describe('voice "Next" is what the next log_set logs (QA 2 on #809)', () => {
  /**
   * The server answers a log_set with "Next: …" from the snapshot's queue after that set (queue[1]),
   * and the next log_set logs the snapshot the phone publishes after applying it (its queue[0]). So,
   * at every step of a workout, the new snapshot's first set must be the old one's second.
   */
  const snap = (d: GymDraft) => buildSnapshot(d, { version: 1, units: 'lb', now: NOW, voiceControl: true })!;
  function walk(start: GymDraft, from = 1): string[] {
    const mismatches: string[] = [];
    let d = stampLiveKeys(start);
    for (let n = from; n < from + 120; n++) {
      const s = snap(d);
      if (s.queue.length === 0) break;
      // Each log_set a little later than the last, as at the gym
      const out = applyLiveCommands(d, [setDone(n, s.queue[0], { at: new Date(T0 + n * 10_000).toISOString() })], ctx);
      expect(resultOf(out, n)).toEqual(applied);
      d = stampLiveKeys(out.draft);
      const next = snap(d).queue[0] ?? null;
      const announced = s.queue[1] ?? null;
      if (JSON.stringify(next) !== JSON.stringify(announced)) mismatches.push(`after ${JSON.stringify(s.queue[0])}: announced ${JSON.stringify(announced)}, logged ${JSON.stringify(next)}`);
    }
    expect(snap(d).queue).toEqual([]);
    return mismatches;
  }
  /** `n` more working rows on a plan slot, as Add a set makes them. */
  const more = (d: GymDraft, slot: SlotId, n: number): GymDraft => {
    let x = d.exercises[slot];
    for (let i = 0; i < n; i++) x = addWorkingSet(x, 10);
    return { ...d, exercises: { ...d.exercises, [slot]: x } };
  };

  it('the plan as it is: required sets only', () => {
    expect(walk(liveDraft())).toEqual([]);
  });

  it('a lift with a set added past its required ones (an optional 3rd)', () => {
    expect(walk(more(liveDraft(), 'leg-press', 1))).toEqual([]);
  });

  it('extra sets left, then Start now on another lift: voice moves on to it, and back for the extras after', () => {
    let d = stampLiveKeys(more(liveDraft(), 'leg-press', 1));
    // Leg press's two required sets by voice; its extra 3rd is next
    for (let n = 1; n <= 2; n++) {
      const s = snap(d);
      expect(s.queue[0].exerciseId).toBe('leg-press');
      d = stampLiveKeys(applyLiveCommands(d, [setDone(n, s.queue[0], { at: new Date(T0 + n * 10_000).toISOString() })], ctx).draft);
    }
    expect(snap(d).queue[0].exerciseId).toBe('leg-press');
    // Start now on the seated row (a tap on the phone): it's current for voice
    d = stampLiveKeys(startNow(d, 'seated-row'));
    expect(snap(d).queue[0].exerciseId).toBe('seated-row');
    // And from there every announcement still matches what's logged (new command ids)
    expect(walk(d, 3)).toEqual([]);
  });

  it('do_later acts on the lift voice is on (its extra set next), and voice moves on from it (QA 2 on #812)', () => {
    let d = stampLiveKeys(more(liveDraft(), 'leg-press', 1));
    // Leg press's warm-up and required sets by voice, until the phone's own current lift moves on
    let n = 1;
    for (; activeSlot(d) === 'leg-press' && n < 10; n++) {
      const s = snap(d);
      d = stampLiveKeys(applyLiveCommands(d, [setDone(n, s.queue[0], { at: new Date(T0 + n * 10_000).toISOString() })], ctx).draft);
    }
    // Voice is on leg press's extra 3rd; the phone's own current lift has moved on
    expect(snap(d).queue[0].exerciseId).toBe('leg-press');
    const phoneCurrent = activeSlot(d);
    expect(phoneCurrent).not.toBe('leg-press');
    const out = applyLiveCommands(d, [doLaterCmd(n)], ctx);
    expect(resultOf(out, n)).toEqual(applied);
    d = stampLiveKeys(out.draft);
    // Leg press went to later, not the phone's current lift
    expect(d.order!.indexOf('leg-press')).toBeGreaterThan(d.order!.indexOf(phoneCurrent!));
    // Voice moved on, and leg press's extra set is still to come
    const q = snap(d).queue;
    expect(q[0].exerciseId).not.toBe('leg-press');
    expect(q.some((r) => r.exerciseId === 'leg-press')).toBe(true);
    // From here every announcement still matches what's logged
    expect(walk(d, n + 1)).toEqual([]);
  });

  it('two lifts with extra sets past the plan’s, and an added lift with one too', () => {
    let d = more(more(liveDraft(), 'leg-press', 2), 'seated-row', 1);
    d = addLift(d, 'db-row');
    d = { ...d, added: d.added!.map((a) => ({ ...a, sets: addWorkingSet({ ...a, exercise: a.id, status: 'main' }, 10).sets })) };
    expect(walk(d)).toEqual([]);
  });
});

describe('skip_lift (§5)', () => {
  it('skips the current plan lift as Skip does (skipForSession), and its undo brings it back as it was', () => {
    const d = liveDraft();
    expect(currentLift(d)).toBe('leg-press');
    const out = applyLiveCommands(d, [skipCmd(1, 'leg-press')], ctx);
    expect(resultOf(out, 1)).toEqual(applied);
    expect(out.draft.exercises['leg-press'].skippedForSession).toBe(true);
    expect(out.skipped).toEqual([uuid(1)]);
    expect(currentLift(out.draft)).not.toBe('leg-press');

    const back = applyLiveCommands(out.draft, [undoCmd(2, uuid(1))], ctx);
    expect(resultOf(back, 2)).toEqual(applied);
    expect(back.draft.exercises['leg-press']).toEqual(d.exercises['leg-press']);
    expect(back.draft.live?.skips?.[uuid(1)]?.undone).toBe(true);
  });

  it('refused (changed) for a lift that is not the current one, or once any set of it is done', () => {
    const d = liveDraft();
    expect(resultOf(applyLiveCommands(d, [skipCmd(1, 'chest-press')], ctx), 1)).toEqual(refused('changed'));
    const sets = d.exercises['leg-press'].sets;
    const warm = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], sets: toggleSetDone(sets, sets.findIndex((s) => s.warmup), T0) } } };
    const out = applyLiveCommands(warm, [skipCmd(1, 'leg-press')], ctx);
    expect(resultOf(out, 1)).toEqual(refused('changed'));
    expect(out.draft.exercises['leg-press']).toEqual(warm.exercises['leg-press']);
  });

  it('an added lift with a done set (a warm-up too) is never skipped: its done sets would be lost (QA 1 on #792)', () => {
    const d = addedUp('db-row');
    const a = d.added![0];
    const ticked: GymDraft = { ...d, added: [{ ...a, sets: toggleSetDone(a.sets, 0, T0 + 60_000) }] };
    expect(currentLift(ticked)).toBe('db-row');
    const out = applyLiveCommands(ticked, [skipCmd(1, 'db-row')], ctx);
    expect(resultOf(out, 1)).toEqual(refused('changed'));
    expect(out.draft.added).toEqual(ticked.added);
  });

  it('an undo is refused once the skipped slot has sets again (QA 1 on #792)', () => {
    const out = applyLiveCommands(liveDraft(), [skipCmd(1, 'leg-press')], ctx);
    const x = out.draft.exercises['leg-press'];
    const refilled: GymDraft = { ...out.draft, exercises: { ...out.draft.exercises, 'leg-press': { ...x, sets: [{ setIndex: 1, warmup: false, reps: 10, done: false }] } } };
    const back = applyLiveCommands(refilled, [undoCmd(2, uuid(1))], ctx);
    expect(resultOf(back, 2)).toEqual(refused('changed'));
    expect(back.draft.exercises['leg-press']).toEqual(refilled.exercises['leg-press']);
  });

  it('skips an added lift (skipAddedLift on), and its undo un-skips it', () => {
    const d = addedUp('db-row');
    expect(currentLift(d)).toBe('db-row');
    const out = applyLiveCommands(d, [skipCmd(1, 'db-row')], ctx);
    expect(resultOf(out, 1)).toEqual(applied);
    expect(out.draft.added?.[0].skipped).toBe(true);
    const back = applyLiveCommands(out.draft, [undoCmd(2, uuid(1))], ctx);
    expect(resultOf(back, 2)).toEqual(applied);
    expect(back.draft.added?.[0].skipped).toBeUndefined();
  });

  it("an undone skip never makes two entries: the lift back in the session another way refuses it (QA 3)", () => {
    const d = liveDraft();
    const out = applyLiveCommands(d, [skipCmd(1, 'leg-press')], ctx);
    // The slot's exercise is in today's session again as an added entry (as add_lift or the phone could)
    const readded: GymDraft = { ...out.draft, added: [{ id: 'leg-press', weightText: '', unit: 'lb', sets: [] }] };
    const back = applyLiveCommands(readded, [undoCmd(2, uuid(1))], ctx);
    expect(resultOf(back, 2)).toEqual(refused('changed'));
    expect(back.draft.exercises['leg-press'].skippedForSession).toBe(true);
  });

  it("the toast's Undo un-skips on the phone; a later voice undo then has nothing left to do", () => {
    const out = applyLiveCommands(liveDraft(), [skipCmd(1, 'leg-press')], ctx);
    const local = undoVoiceSkips(out.draft, out.skipped);
    expect(local.exercises['leg-press'].skippedForSession).toBeUndefined();
    expect(resultOf(applyLiveCommands(local, [undoCmd(2, uuid(1))], ctx), 2)).toEqual(applied);
  });
});

describe('set_weight (§6)', () => {
  it("sets the current lift's undone working sets, snapped to its step; warm-ups and done sets keep theirs", () => {
    const d = liveDraft();
    const x = d.exercises['leg-press'];
    const first = x.sets.findIndex((s) => !s.warmup);
    const ticked = { ...d, exercises: { ...d.exercises, 'leg-press': { ...x, sets: toggleSetDone(x.sets, first, T0) } } };
    const out = applyLiveCommands(ticked, [setWeightCmd(1, 'leg-press', 121)], ctx);
    expect(resultOf(out, 1)).toEqual(applied);
    const after = out.draft.exercises['leg-press'];
    const before = ticked.exercises['leg-press'];
    after.sets.forEach((s, i) => {
      // A warm-up shows the weight it showed before; a done set never changes; the rest take 120
      if (s.warmup) expect(setWeight(after, i)).toBe(setWeight(before, i));
      else if (i === first) expect(s).toEqual(before.sets[i]);
      else expect(s.weight).toBe(120);
    });
    // The card's Weight moves with them (QA 1 and the PM on #792)
    expect(after.weightText).toBe('120');
  });

  it('converts from the other unit and snaps to the lift grid', () => {
    const out = applyLiveCommands(liveDraft(), [setWeightCmd(1, 'leg-press', 50, 'kg')], ctx);
    const working = out.draft.exercises['leg-press'].sets.filter((s) => !s.warmup);
    // 50 kg is 110.2 lb: the nearest 5 lb step
    expect(working.every((s) => s.weight === 110)).toBe(true);
  });

  it('refused changed for another lift, invalid past the bounds', () => {
    expect(resultOf(applyLiveCommands(liveDraft(), [setWeightCmd(1, 'chest-press', 60)], ctx), 1)).toEqual(refused('changed'));
    expect(resultOf(applyLiveCommands(liveDraft(), [setWeightCmd(1, 'leg-press', 1990, 'kg')], ctx), 1)).toEqual(refused('invalid'));
  });

  it('"Changed by Claude" until the lift\'s next tick', () => {
    const out = applyLiveCommands(liveDraft(), [setWeightCmd(1, 'leg-press', 120)], ctx);
    expect(changedByVoice(out.draft, 'leg-press')).toBe(true);
    expect(changedByVoice(out.draft, 'chest-press')).toBe(false);
    const x = out.draft.exercises['leg-press'];
    const after = { ...out.draft, exercises: { ...out.draft.exercises, 'leg-press': { ...x, sets: toggleSetDone(x.sets, 0, NOW) } } };
    expect(changedByVoice(after, 'leg-press')).toBe(false);
  });

  it('a set_done that took its weight from a refused set_weight is refused too (weightOf)', () => {
    const q = liveQueue(liveDraft())[0];
    const ref = { exerciseId: 'leg-press', setIndex: liftOf(liveDraft(), q.slot)!.sets[q.row].liveKey! };
    const out = applyLiveCommands(liveDraft(), [setWeightCmd(1, 'chest-press', 120), setDone(2, ref, { weightOf: uuid(1) })], ctx);
    expect(resultOf(out, 1)).toEqual(refused('changed'));
    expect(resultOf(out, 2)).toEqual(refused('changed'));
    const ok = applyLiveCommands(liveDraft(), [setWeightCmd(1, 'leg-press', 120), setDone(2, ref, { weightOf: uuid(1) })], ctx);
    expect(resultOf(ok, 2)).toEqual(applied);
  });
});

describe('add_lift (§7)', () => {
  it('adds the lift as "Add a lift" does, at the end of today\'s added lifts', () => {
    const out = applyLiveCommands(liveDraft(), [addLiftCmd(1, 'db-row')], ctx);
    expect(resultOf(out, 1)).toEqual(applied);
    expect(out.draft.added?.map((a) => a.id)).toEqual(['db-row']);
    expect(out.draft.added?.[0].notSetUp).toBeUndefined();
  });

  it('a lift this gym can\'t do is added "not set up"', () => {
    const out = applyLiveCommands(liveDraft(), [addLiftCmd(1, 'leg-extension')], ctx);
    expect(resultOf(out, 1)).toEqual(applied);
    expect(out.draft.added?.[0].notSetUp).toBe(true);
  });

  it("refused (changed) for each of the phone's own checks", () => {
    const d = liveDraft();
    const no = (draft: GymDraft, id: string, c = ctx) => expect(resultOf(applyLiveCommands(draft, [addLiftCmd(1, id)], c), 1)).toEqual(refused('changed'));
    // "Add a lift" off on this phone
    no(d, 'db-row', { now: NOW, canAddLift: false });
    no(d, 'db-row', { now: NOW } as typeof ctx);
    // a plan slot id; already in the session
    no(d, 'leg-press');
    no(withAdded(d, 'db-row'), 'db-row');
    // a ninth added lift
    let full = d;
    for (const id of ['db-row', 'goblet-squat', 'db-bench', 'incline-pushup', 'box-squat-bw', 'band-row', 'band-pulldown', 'pec-deck']) full = addLift(full, id);
    expect(full.added).toHaveLength(8);
    no(full, 'kb-row');
  });

  it('never a lift behind the rack-safeties question or a tier note (defence in depth)', () => {
    const d = liveDraft();
    for (const id of ['barbell-back-squat', 'barbell-bench-press', 'barbell-deadlift', 'barbell-row']) {
      expect(resultOf(applyLiveCommands(d, [addLiftCmd(1, id)], ctx), 1)).toEqual(refused('changed'));
    }
    // A gym with a barbell and a rack with safeties: the tier note still keeps it on the phone
    const home = { ...d, equipment: { ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as GymDraft['equipment'] };
    expect(safetiesGated(home.equipment, 'barbell-back-squat')).toBe(false);
    expect(resultOf(applyLiveCommands(home, [addLiftCmd(1, 'barbell-back-squat')], ctx), 1)).toEqual(refused('changed'));
  });

  it('an outside id fails the shared schema (invalid), never a crash', () => {
    expect(resultOf(applyLiveCommands(liveDraft(), [addLiftCmd(1, 'not-a-lift')], ctx), 1)).toEqual(refused('invalid'));
  });

  it('a second undo of an add already undone leaves a lift added again since (QA 3 on #792)', () => {
    const first = applyLiveCommands(liveDraft(), [addLiftCmd(1, 'db-row'), undoCmd(2, uuid(1)), addLiftCmd(3, 'db-row')], ctx);
    expect(first.draft.added?.map((a) => a.id)).toEqual(['db-row']);
    const again = applyLiveCommands(first.draft, [undoCmd(4, uuid(1))], ctx);
    expect(resultOf(again, 4)).toEqual(applied);
    expect(again.draft.added).toEqual(first.draft.added);
  });

  it('its undo removes the lift before any set is ticked; after a tick it is refused; add, undo, add again', () => {
    const out = applyLiveCommands(liveDraft(), [addLiftCmd(1, 'db-row')], ctx);
    const undone = applyLiveCommands(out.draft, [undoCmd(2, uuid(1))], ctx);
    expect(resultOf(undone, 2)).toEqual(applied);
    expect(undone.draft.added).toBeUndefined();
    const again = applyLiveCommands(undone.draft, [addLiftCmd(3, 'db-row')], ctx);
    expect(resultOf(again, 3)).toEqual(applied);
    expect(again.draft.added?.map((a) => a.id)).toEqual(['db-row']);

    const a = out.draft.added![0];
    const ticked: GymDraft = { ...out.draft, added: [{ ...a, sets: toggleSetDone(a.sets, a.sets.findIndex((s) => !s.warmup), NOW) }] };
    const late = applyLiveCommands(ticked, [undoCmd(2, uuid(1))], ctx);
    expect(resultOf(late, 2)).toEqual(refused('changed'));
    expect(late.draft.added).toHaveLength(1);
  });
});

describe('finish (§4)', () => {
  it('refused (changed) while a working set is left: ending early stays on the phone', () => {
    const d = liveDraft();
    expect(setsLeft(d)).toBeGreaterThan(0);
    const out = applyLiveCommands(d, [finishCmd(1)], ctx);
    expect(resultOf(out, 1)).toEqual(refused('changed'));
    expect(out.finished).toBe(false);
  });

  it('skip every lift left by voice, wait for the phone, then end: refused (QA 3 and Security on #792)', () => {
    // Everything done but the shoulder press, a plan slot: voice skips it and the phone applies the skip
    const d0 = allDone(liveDraft());
    const sp = liveDraft().exercises['shoulder-press'];
    const d = stampLiveKeys({ ...d0, exercises: { ...d0.exercises, 'shoulder-press': sp } });
    expect(currentLift(d)).toBe('shoulder-press');
    const skipped = applyLiveCommands(d, [skipCmd(1, 'shoulder-press')], ctx);
    expect(resultOf(skipped, 1)).toEqual(applied);
    // The slot is empty now, so its sets aren't "left" the plain way...
    expect(setsLeft(skipped.draft)).toBe(0);
    // ...but a voice finish is still refused, and the snapshot republished meanwhile changes nothing
    expect(buildSnapshot(skipped.draft, { version: 1, units: 'lb', now: NOW, voiceControl: true })).not.toBeNull();
    const out = applyLiveCommands(skipped.draft, [finishCmd(2)], ctx);
    expect(resultOf(out, 2)).toEqual(refused('changed'));
    expect(out.finished).toBe(false);
    // Undo the skip and do its sets: then it ends
    const back = applyLiveCommands(skipped.draft, [undoCmd(3, uuid(1))], ctx).draft;
    expect(applyLiveCommands(allDone(back), [finishCmd(4)], ctx).finished).toBe(true);
  });

  it('a voice-skipped slot brought back another way (a swap re-pick) counts as usual: done, the workout ends (Security on #792)', () => {
    const d0 = allDone(liveDraft());
    const sp = liveDraft().exercises['shoulder-press'];
    const d = stampLiveKeys({ ...d0, exercises: { ...d0.exercises, 'shoulder-press': sp } });
    const skipped = applyLiveCommands(d, [skipCmd(1, 'shoulder-press')], ctx).draft;
    // Back on the phone as a swap with fresh sets (a re-pick that rebuilds the slot), not by undo: the skip stays applied
    const back: GymDraft = stampLiveKeys({ ...skipped, exercises: { ...skipped.exercises, 'shoulder-press': { ...sp, exercise: 'db-shoulder-press', status: 'swap' } } });
    expect(back.exercises['shoulder-press'].sets.some((x) => !x.done && !x.warmup)).toBe(true);
    expect(back.exercises['shoulder-press'].skippedForSession).toBeUndefined();
    expect(back.live?.skips?.[uuid(1)]?.undone).toBeUndefined();
    // Not done yet: refused by its own sets (setsLeft)
    expect(resultOf(applyLiveCommands(back, [finishCmd(2)], ctx), 2)).toEqual(refused('changed'));
    // Done: it ends
    expect(applyLiveCommands(allDone(back), [finishCmd(3)], ctx).finished).toBe(true);
  });

  it("a voice skip's undone warm-ups alone never block a voice finish (QA 3 on #792)", () => {
    const d0 = allDone(liveDraft());
    const sp = d0.exercises['leg-press'];
    // The leg press skipped by voice, its sets then only warm-ups to do (working ones done)
    const before = { ...sp, sets: sp.sets.map((x) => (x.warmup ? { ...x, done: false, doneAt: undefined } : x)) };
    expect(before.sets.some((x) => x.warmup && !x.done)).toBe(true);
    const skippedSlot = { ...sp, exercise: null, status: 'allBusy' as const, sets: [], skippedForSession: true };
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'leg-press': skippedSlot }, live: { ...d0.live, skips: { [uuid(9)]: { slot: 'leg-press', before } } } };
    expect(voiceSkippedLeft(d)).toBe(0);
    expect(applyLiveCommands(d, [finishCmd(1)], ctx).finished).toBe(true);
  });

  it('the same with an added lift skipped by voice', () => {
    const d = addedUp('db-row');
    const skipped = applyLiveCommands(d, [skipCmd(1, 'db-row')], ctx);
    expect(skipped.draft.added![0].skipped).toBe(true);
    expect(setsLeft(skipped.draft)).toBe(0);
    expect(resultOf(applyLiveCommands(skipped.draft, [finishCmd(2)], ctx), 2)).toEqual(refused('changed'));
  });

  it('a lift skipped on the phone itself still lets the workout end, as today', () => {
    const d0 = allDone(liveDraft());
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'shoulder-press': { ...d0.exercises['shoulder-press'], exercise: null, status: 'allBusy', sets: [], skippedForSession: true } } };
    expect(applyLiveCommands(d, [finishCmd(1)], ctx).finished).toBe(true);
  });

  it('applied after the commands before it; any command after it is refused session_closed', () => {
    const d = allDone(liveDraft());
    const out = applyLiveCommands(d, [setWeightCmd(1, 'leg-press', 120), finishCmd(2), doLaterCmd(3), addLiftCmd(4, 'db-row')], ctx);
    expect(resultOf(out, 1)).toEqual(refused('changed'));
    expect(resultOf(out, 2)).toEqual(applied);
    expect(resultOf(out, 3)).toEqual(refused('session_closed'));
    expect(resultOf(out, 4)).toEqual(refused('session_closed'));
    expect(out.finished).toBe(true);
    expect(out.draft.added).toBeUndefined();
    // A re-poll posts the same results and finishes nothing twice
    const again = applyLiveCommands(out.draft, [finishCmd(2), finishCmd(5)], ctx);
    expect(resultOf(again, 2)).toEqual(applied);
    expect(resultOf(again, 5)).toEqual(refused('session_closed'));
    expect(again.finished).toBe(false);
  });

  it('a running cardio timer is credited for its elapsed minutes (End workout and a voice finish)', () => {
    const d = { ...liveDraft(), finisher: { endAt: T0 + 20 * 60_000, startedAt: T0, doneMinutes: null } };
    const out = creditRunningCardio(d, T0 + 7 * 60_000 + 10_000);
    expect(out.finisher).toEqual({ endAt: null, startedAt: T0, doneMinutes: 7 });
    expect(out.warmup).toBe(d.warmup);
    expect(creditRunningCardio(liveDraft(), T0)).toEqual(liveDraft());
  });
});

describe('the snapshot (§2)', () => {
  const input = { version: 0, units: 'lb' as const, now: NOW };

  it("without voiceControl: the plan's lifts only, no accepts (an older server's strict schema)", () => {
    const d = withAdded(liveDraft(), 'db-row');
    const s = buildSnapshot(d, input)!;
    expect(s.accepts).toBeUndefined();
    expect(s.added).toBeUndefined();
    expect(s.exercises.map((e) => e.exerciseId)).not.toContain('db-row');
    expect(s.queue.some((r) => r.exerciseId === 'db-row')).toBe(false);
  });

  it('with it: accepts (fixed per build), the added count, added lifts listed with their flags and queued after the plan', () => {
    let d = withAdded(withAdded(liveDraft(), 'db-row'), 'goblet-squat');
    d = stampLiveKeys(skipAddedLift(d, 'goblet-squat', true));
    const s = buildSnapshot(d, { ...input, voiceControl: true })!;
    expect(LiveSnapshot.safeParse(s).success).toBe(true);
    expect(s.accepts).toEqual(['finish', 'skip_lift', 'set_weight', 'add_lift']);
    expect(s.added).toBe(2);
    expect(s.exercises.find((e) => e.exerciseId === 'db-row')).toMatchObject({ added: true });
    expect(s.exercises.find((e) => e.exerciseId === 'goblet-squat')).toMatchObject({ added: true, skipped: true });
    const firstAdded = s.queue.findIndex((r) => r.exerciseId === 'db-row');
    expect(firstAdded).toBeGreaterThan(0);
    expect(s.queue.slice(firstAdded).every((r) => r.exerciseId === 'db-row')).toBe(true);
    expect(s.queue.some((r) => r.exerciseId === 'goblet-squat')).toBe(false);
  });

  it('with the plan done, the added lift is current', () => {
    const s = buildSnapshot(addedUp('db-row'), { ...input, voiceControl: true })!;
    expect(s.current?.exerciseId).toBe('db-row');
  });

  it('a stored draft keeps its voice records through upgradeDraft; malformed ones are dropped', () => {
    const out = applyLiveCommands(liveDraft(), [skipCmd(1, 'leg-press'), addLiftCmd(2, 'db-row'), setWeightCmd(3, 'chest-press', 60)], ctx);
    const stored = JSON.parse(JSON.stringify(out.draft)) as GymDraft;
    const back = upgradeDraft(stored)!;
    expect(back.live?.skips).toEqual(out.draft.live?.skips);
    expect(back.live?.adds).toEqual(out.draft.live?.adds);
    const bad = upgradeDraft({ ...stored, live: { ...stored.live, skips: { x: { slot: 'nope' } }, adds: { y: { id: 7 } }, weights: { 'leg-press': { clientId: 1 } }, finished: 'yes' } })!;
    expect(bad.live?.skips).toEqual({});
    expect(bad.live?.adds).toEqual({});
    expect(bad.live?.weights).toEqual({});
    expect(bad.live?.finished).toBeUndefined();
  });
});

describe('a barbell lift whose tier note is unanswered stays out of voice (Security and the PM on #790)', () => {
  const DEADLIFT = 'barbell-deadlift';
  const input = { version: 0, units: 'lb' as const, now: NOW, voiceControl: true };
  /** The plan's lifts done, the deadlift added (its sets keyed): it would be the current lift. */
  const withDeadlift = () => addedUp(DEADLIFT);
  const deadliftRef = (d: GymDraft) => ({ exerciseId: DEADLIFT, setIndex: liftOf(d, DEADLIFT)!.sets.find((s) => !s.warmup)!.liveKey! });

  it('on a caution day: listed with its sets, never queued or current', () => {
    const s = buildSnapshot(withDeadlift(), { ...input, tier: 'caution' })!;
    expect(s.exercises.find((e) => e.exerciseId === DEADLIFT)?.sets.length).toBeGreaterThan(0);
    expect(s.queue.some((r) => r.exerciseId === DEADLIFT)).toBe(false);
    expect(s.current?.exerciseId).not.toBe(DEADLIFT);
    // Tier none (or start): it's the current lift as usual
    expect(buildSnapshot(withDeadlift(), { ...input, tier: 'start' })!.current?.exerciseId).toBe(DEADLIFT);
  });

  it('a set_done, skip_lift or set_weight naming it is refused (changed); the draft is unchanged', () => {
    const d = withDeadlift();
    const c = { ...ctx, tier: 'refer' };
    const out = applyLiveCommands(d, [setDone(1, deadliftRef(d)), skipCmd(2, DEADLIFT), setWeightCmd(3, DEADLIFT, 95)], c);
    expect([resultOf(out, 1), resultOf(out, 2), resultOf(out, 3)]).toEqual([refused('changed'), refused('changed'), refused('changed')]);
    expect(out.draft.added).toEqual(d.added);
  });

  it('once its note is answered on the phone (tierNoted), voice reaches it', () => {
    const d = { ...withDeadlift(), tierNoted: [DEADLIFT] };
    expect(buildSnapshot(d, { ...input, tier: 'caution' })!.current?.exerciseId).toBe(DEADLIFT);
    expect(resultOf(applyLiveCommands(d, [setDone(1, deadliftRef(d))], { ...ctx, tier: 'caution' }), 1)).toEqual(applied);
  });

  it('its undone working sets still block a voice finish', () => {
    const d = withDeadlift();
    const out = applyLiveCommands(d, [finishCmd(1)], { ...ctx, tier: 'caution' });
    expect(resultOf(out, 1)).toEqual(refused('changed'));
    expect(out.finished).toBe(false);
  });

  it('add_lift reads the gym as it is now: a safeties-gated lift is refused (as is every tier-note lift)', () => {
    const d = { ...liveDraft(), equipment: { ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as GymDraft['equipment'] };
    const down = { ...ctx, liveEquipment: { ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as GymDraft['equipment'] };
    expect(resultOf(applyLiveCommands(d, [addLiftCmd(1, 'barbell-back-squat')], down), 1)).toEqual(refused('changed'));
  });
});
