/**
 * The live snapshot (mcp-live-gym.md §2): `queue` is the gym day's own order (the screen's own
 * functions walk it), `current` its head, weights in the user's unit, ids and numbers only, and it
 * always passes the shared schema.
 */
import { LiveSnapshot, type LiveSetRef } from '@nokaru/shared';

import { createRepeatDraft, doLater, setWeight, startNow, tickSet, toggleSetDone, withSetWeight, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { skipForSession, swapTo } from '../../swap';
import { syncWarmups } from '../../warmupSync';
import { liftWeight } from '../apply';
import { buildSnapshot, findLiveSet, liveQueue, liveRef, liveSetIndex, LIVE_WORKING_BASE, snapshotKey } from '../snapshot';
import { bigBox, liveDraft, SESSION, T0 } from '../testing';

const snap = (d: GymDraft, o: Partial<Parameters<typeof buildSnapshot>[1]> = {}) => {
  const s = buildSnapshot(d, { version: 0, units: 'lb', now: T0, ...o });
  if (!s) throw new Error('no snapshot');
  return s;
};
const slotsOf = (d: GymDraft) => liveQueue(d).map((q) => q.slot);
const tick = (d: GymDraft, slot: SlotId, row: number): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: toggleSetDone(d.exercises[slot].sets, row, T0) } },
});
const tickAll = (d: GymDraft, slot: SlotId) => d.exercises[slot].sets.reduce((x, _, i) => (x.exercises[slot].sets[i].done ? x : tick(x, slot, i)), d);
/** The slots in queue order, each once. */
const liftOrder = (d: GymDraft) => slotsOf(d).filter((s, i, a) => a.indexOf(s) === i);

describe('the queue: the gym day order', () => {
  it("starts at the current lift with its warm-ups first, each lift's sets in card order, every undone set once", () => {
    const d = liveDraft();
    const q = liveQueue(d);
    expect(q[0].slot).toBe('leg-press');
    // Leg press: warm-up rows first, then sets 1…n
    const leg = q.filter((x) => x.slot === 'leg-press').map((x) => x.row);
    expect(leg).toEqual(d.exercises['leg-press'].sets.map((_, i) => i));
    expect(d.exercises['leg-press'].sets[leg[0]].warmup).toBe(true);
    const total = Object.values(d.exercises).reduce((n, x) => n + x.sets.filter((s) => !s.done).length, 0);
    expect(q).toHaveLength(total);
    expect(new Set(q.map((x) => `${x.slot}/${x.row}`)).size).toBe(total);
  });

  it('follows the program order of the lifts', () => {
    expect(liftOrder(liveDraft())).toEqual(['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press']);
  });

  it("Do later moves the lift's sets behind the others", () => {
    const d = doLater(liveDraft(), 'leg-press');
    expect(liftOrder(d)).toEqual(['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press', 'leg-press']);
  });

  it("Start now leads with the chosen lift, then the day's order from where it is", () => {
    const d = startNow(liveDraft(), 'lat-pulldown');
    const order = liftOrder(d);
    expect(order[0]).toBe('lat-pulldown');
    expect(order).toHaveLength(6);
  });

  it('a skipped lift is left out; a swap is named as the swap', () => {
    const d = swapTo(skipForSession(liveDraft(), 'seated-row'), 'chest-press', 'db-bench');
    expect(slotsOf(d)).not.toContain('seated-row');
    const s = snap(d);
    expect(s.exercises.map((e) => e.exerciseId)).toEqual(['leg-press', 'db-bench', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press']);
    expect(s.queue.some((r) => r.exerciseId === 'chest-press')).toBe(false);
  });

  it('done sets drop out, and the next one leads', () => {
    let d = liveDraft();
    d = tick(d, 'leg-press', 0);
    const s = snap(d);
    expect(s.current).toMatchObject({ exerciseId: 'leg-press', setIndex: liveSetIndex(d.exercises['leg-press'].sets, 1) });
    expect(s.queue[0]).toEqual({ exerciseId: s.current!.exerciseId, setIndex: s.current!.setIndex });
  });

  it('a lift finished hands over to the next in the order; everything done: no current, an empty queue', () => {
    let d = tickAll(liveDraft(), 'leg-press');
    expect(snap(d).current?.exerciseId).toBe('chest-press');
    for (const slot of Object.keys(d.exercises) as SlotId[]) d = tickAll(d, slot);
    const s = snap(d);
    expect(s.current).toBeNull();
    expect(s.next).toBeNull();
    expect(s.queue).toEqual([]);
  });

  it('a repeat: only its lifts, in its order', () => {
    const SET = (exerciseId: string, setIndex: number, o: object = {}) => ({ exerciseId, setIndex, warmup: false, weight: 50, unit: 'lb' as const, reps: 10, done: true, ...o });
    const d = syncWarmups(
      createRepeatDraft({
        source: { clientId: SESSION.replace('1', '9'), sequenceNo: 7, localDate: '2026-12-01', sets: [SET('chest-press', 1), SET('leg-press', 1), SET('seated-row', 1)] },
        fill: 'next',
        clientId: SESSION,
        sequenceNo: 7,
        localDate: '2026-12-02',
        now: T0,
        gym: bigBox(),
        last: {},
      }),
      { mode: 'auto' },
    );
    expect(liftOrder(d)).toEqual(['chest-press', 'leg-press', 'seated-row']);
  });
});

describe('the snapshot', () => {
  it('passes the shared schema, with the session, its start and the version', () => {
    const d = liveDraft();
    const s = snap(d, { version: 7 });
    expect(LiveSnapshot.safeParse(s).success).toBe(true);
    expect(s).toMatchObject({ sessionClientId: SESSION, openedAt: new Date(T0).toISOString(), version: 7, units: 'lb', restEndsAt: null });
  });

  it('current: the first queued set with its planned values; a warm-up reads as warm-up 1', () => {
    const d = liveDraft();
    const s = snap(d);
    const sets = d.exercises['leg-press'].sets;
    expect(s.current).toEqual({
      exerciseId: 'leg-press',
      setIndex: 0,
      warmup: true,
      setNo: 1,
      setsInExercise: sets.filter((x) => x.warmup).length,
      reps: sets[0].reps,
      weight: setWeight(d.exercises['leg-press'], 0),
    });
  });

  it('a working set counts working sets only: set 2 of 3', () => {
    let d = liveDraft();
    const sets = d.exercises['leg-press'].sets;
    const first = sets.findIndex((s) => !s.warmup);
    for (let i = 0; i <= first; i++) d = tick(d, 'leg-press', i);
    const s = snap(d);
    const working = sets.filter((x) => !x.warmup).length;
    expect(s.current).toMatchObject({ warmup: false, setNo: 2, setsInExercise: working, setIndex: LIVE_WORKING_BASE + 1, weight: 100 });
  });

  it("next: the next lift, its working sets to do and its first one's values", () => {
    const s = snap(liveDraft());
    expect(s.next).toEqual({ exerciseId: 'chest-press', sets: liveDraft().exercises['chest-press'].sets.filter((x) => !x.warmup).length, reps: 10, weight: 50 });
  });

  it("a set's own weight (#509) is the one given, not the lift's", () => {
    const d0 = liveDraft();
    const first = d0.exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'leg-press': { ...d0.exercises['leg-press'], sets: withSetWeight(d0.exercises['leg-press'].sets, first + 1, 110) } } };
    const leg = snap(d).exercises.find((e) => e.exerciseId === 'leg-press')!;
    expect(leg.sets.find((x) => x.setIndex === LIVE_WORKING_BASE)!.weight).toBe(100);
    expect(leg.sets.find((x) => x.setIndex === LIVE_WORKING_BASE + 1)!.weight).toBe(110);
  });

  it('a done set shows what was lifted, and done', () => {
    const d0 = liveDraft();
    const x = d0.exercises['chest-press'];
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'chest-press': { ...x, sets: tickSet(x.sets, 0, T0, 55) } } };
    const chest = snap(d).exercises.find((e) => e.exerciseId === 'chest-press')!;
    expect(chest.sets[0]).toMatchObject({ done: true, weight: 55 });
  });

  it("weights in the user's unit: a kg lift for a pounds user is converted, on the user's grid", () => {
    const d0 = liveDraft();
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'chest-press': { ...d0.exercises['chest-press'], unit: 'kg', weightText: '20' } } };
    const chest = snap(d).exercises.find((e) => e.exerciseId === 'chest-press')!;
    // 20 kg = 44.1 lb, said as 45 (the 5 lb grid)
    expect(chest.sets.find((x) => !x.warmup)!.weight).toBe(45);
    const metric = snap(d, { units: 'kg' });
    expect(metric.units).toBe('kg');
    expect(metric.exercises.find((e) => e.exerciseId === 'chest-press')!.sets.find((x) => !x.warmup)!.weight).toBe(20);
    expect(metric.exercises.find((e) => e.exerciseId === 'leg-press')!.sets.find((x) => !x.warmup)!.weight).toBe(45);
  });

  it('a 47.5 kg lift reads 105 pounds (QA 1 on #562), and 105 said back lands on 47.5 kg', () => {
    const d0 = liveDraft();
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'chest-press': { ...d0.exercises['chest-press'], unit: 'kg', weightText: '47.5' } } };
    const chest = snap(d).exercises.find((e) => e.exerciseId === 'chest-press')!;
    expect(chest.sets.find((x) => !x.warmup)!.weight).toBe(105);
    expect(liftWeight(105, 'lb', 'kg', null)).toBe(47.5);
  });

  it('a rest running gives restEndsAt; an ended one none', () => {
    const d = { ...liveDraft(), rest: { endAt: T0 + 90_000, durationMs: 90_000, nextLabel: 'x' } };
    expect(snap(d).restEndsAt).toBe(new Date(T0 + 90_000).toISOString());
    expect(snap(d, { now: T0 + 90_000 }).restEndsAt).toBeNull();
  });

  it('an exercise outside the library is "user", and its sets are still found', () => {
    const d0 = liveDraft();
    const d: GymDraft = { ...d0, exercises: { ...d0.exercises, 'chest-press': { ...d0.exercises['chest-press'], exercise: 'my-own-thing' } } };
    const s = snap(d);
    expect(s.exercises.map((e) => e.exerciseId)).toContain('user');
    expect(findLiveSet(d, { exerciseId: 'user', setIndex: LIVE_WORKING_BASE })).toEqual({ slot: 'chest-press', row: 0 });
  });

  it('carries ids and numbers only: no names, no gym, no notes', () => {
    const text = JSON.stringify(snap(liveDraft()));
    expect(text).not.toMatch(/Leg press|g-big|notes|gym/i);
  });

  it('the key ignores the version', () => {
    const d = liveDraft();
    expect(snapshotKey(snap(d, { version: 1 }))).toBe(snapshotKey(snap(d, { version: 2 })));
    expect(snapshotKey(snap(d))).not.toBe(snapshotKey(snap(tick(d, 'leg-press', 0))));
  });
});

describe('live set indexes', () => {
  it('a working set keeps its index when the ramp comes or goes', () => {
    const light = liveDraft({ weight: { 'leg-press': '20' } });
    const heavy = syncWarmups({ ...light, exercises: { ...light.exercises, 'leg-press': { ...light.exercises['leg-press'], weightText: '200' } } }, { mode: 'auto' });
    const warmupsOf = (d: GymDraft) => d.exercises['leg-press'].sets.filter((s) => s.warmup).length;
    expect(warmupsOf(heavy)).toBeGreaterThan(warmupsOf(light));
    const set1 = (d: GymDraft) => d.exercises['leg-press'].sets.findIndex((s) => !s.warmup && s.setIndex === 1);
    expect(liveSetIndex(light.exercises['leg-press'].sets, set1(light))).toBe(LIVE_WORKING_BASE);
    expect(liveSetIndex(heavy.exercises['leg-press'].sets, set1(heavy))).toBe(LIVE_WORKING_BASE);
    expect(findLiveSet(heavy, { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE })).toEqual({ slot: 'leg-press', row: set1(heavy) });
  });

  it('finds no set for a swapped lift, a skipped one or a missing index', () => {
    const d = liveDraft();
    const ref: LiveSetRef = liveRef(d, 'chest-press', 0);
    expect(findLiveSet(d, ref)).toEqual({ slot: 'chest-press', row: 0 });
    expect(findLiveSet(swapTo(d, 'chest-press', 'db-bench'), ref)).toBeNull();
    expect(findLiveSet(skipForSession(d, 'chest-press'), ref)).toBeNull();
    expect(findLiveSet(d, { exerciseId: 'chest-press', setIndex: 55 })).toBeNull();
  });
});
