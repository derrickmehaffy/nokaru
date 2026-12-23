/**
 * Voice on a custom plan's day (training-plans.md §8, mcp-voice-control.md §2): the snapshot says
 * `customPlan`, lists the day's lifts as plan lifts (no `added`) by their own ids, and every command
 * works on them as on a built-in slot, including lifts that aren't one of the six slots (QA 2 on #855:
 * a plan lift read as a missing added lift crashed the gym day). Synthetic plan names only.
 */
import { LiveSnapshot, PRESETS } from '@nokaru/shared';

import type { GymRow } from '@/features/gyms/schema';
import { createPlanDraft, type GymDraft } from '../../draft';
import type { SlotId } from '../../library';
import { draftPlanOf } from '../../planDraft';
import type { RunnablePlan } from '../../trainingPlans';
import { syncWarmups } from '../../warmupSync';
import { applyLiveCommands } from '../apply';
import { buildSnapshot, isSlotKey, liftOf, stampLiveKeys, withLiftSets } from '../snapshot';
import { addLiftCmd, liveDraft, setDone, setWeightCmd, skipCmd, T0, uuid } from '../testing';

const NOW = T0 + 30 * 60_000;
const ctx = { now: NOW, canAddLift: true };
const resultOf = (out: ReturnType<typeof applyLiveCommands>, n: number) => out.posts.find((p) => p.clientId === uuid(n))?.result;

const lift = (key: string, exerciseId: string, restSec = 90) => ({ key, exerciseId, sets: 2, optionalSets: 0, repMin: 8, repMax: 12, restSec, warmup: false, progression: 'double' as const });
const PLAN: RunnablePlan = {
  clientId: 'p1',
  documentId: 'plandoc1',
  name: 'Example plan',
  revision: 1,
  weeks: 4,
  days: [{ key: 'a', name: 'Day A', warmupMin: 5, finisherMin: 0, lifts: [lift('a-bench', 'db-bench', 50), lift('a-bridge', 'glute-bridge'), lift('a-legs', 'leg-press')] }],
  lighterWeeks: [],
  weekSets: [],
  weekdays: null,
  lighterLoadPct: null,
  updatedAt: new Date(T0).toISOString(),
};

function planDraft(): GymDraft {
  const d = createPlanDraft({
    clientId: 'c0000000-0000-4000-8000-000000000001',
    sequenceNo: 4,
    localDate: '2026-12-02',
    now: T0,
    gym: { clientId: 'g-big', equipment: PRESETS['big-box'] } as unknown as GymRow,
    plan: draftPlanOf(PLAN, { day: PLAN.days[0], week: 1, beyondPlan: false }),
    last: {},
  });
  const exercises = { ...d.exercises };
  for (const k of Object.keys(exercises) as SlotId[]) exercises[k] = { ...exercises[k], weightText: '40' };
  return stampLiveKeys(syncWarmups({ ...d, exercises }, { mode: 'auto' }));
}

describe('the snapshot of a plan session', () => {
  it('says customPlan and lists the day’s lifts by their own ids, none as added', () => {
    const snap = buildSnapshot(planDraft(), { version: 1, units: 'lb', now: NOW, voiceControl: true })!;
    expect(LiveSnapshot.safeParse(snap).success).toBe(true);
    expect(snap.customPlan).toBe(true);
    expect(snap.exercises.map((e) => [e.exerciseId, e.added ?? false])).toEqual([
      ['db-bench', false],
      ['glute-bridge', false],
      ['leg-press', false],
    ]);
    expect(snap.current?.exerciseId).toBe('db-bench');
  });

  it('a built-in session never says customPlan', () => {
    expect(buildSnapshot(liveDraft(), { version: 1, units: 'lb', now: NOW, voiceControl: true })!.customPlan).toBeUndefined();
  });

  it('keys are the draft’s own: a plan lift is a slot key, an id outside the day is not', () => {
    const d = planDraft();
    expect(isSlotKey(d, 'db-bench')).toBe(true);
    expect(isSlotKey(d, 'glute-bridge')).toBe(true);
    expect(isSlotKey(d, 'chest-press')).toBe(false);
    expect(liftOf(d, 'glute-bridge')).toBe(d.exercises['glute-bridge' as SlotId]);
    expect(withLiftSets(d, 'glute-bridge', []).exercises['glute-bridge' as SlotId].sets).toEqual([]);
  });
});

describe('commands on a plan session', () => {
  it('logs a set of a plan lift that isn’t a built-in slot, as a tap would', () => {
    const d = planDraft();
    const snap = buildSnapshot(d, { version: 1, units: 'lb', now: NOW, voiceControl: true })!;
    const ref = snap.queue[0];
    const out = applyLiveCommands(d, [setDone(1, ref, { weight: 40 })], ctx);
    expect(resultOf(out, 1)).toEqual({ status: 'applied' });
    const bench = out.draft.exercises['db-bench' as SlotId];
    expect(bench.sets.some((s) => s.done)).toBe(true);
  });

  it('a working set logged by voice rests the plan lift’s restSec, as a tap does (QA 2 on #860)', () => {
    const d = planDraft();
    const snap = buildSnapshot(d, { version: 1, units: 'lb', now: NOW, voiceControl: true })!;
    const bench = d.exercises['db-bench' as SlotId];
    const row = bench.sets.findIndex((s) => !s.warmup);
    const ref = snap.queue.find((q) => q.exerciseId === 'db-bench' && q.setIndex === snap.exercises[0].sets[row].setIndex)!;
    const out = applyLiveCommands(d, [setDone(1, ref, { weight: 40, at: new Date(NOW - 5_000).toISOString() })], { ...ctx, wallNow: NOW });
    expect(resultOf(out, 1)).toEqual({ status: 'applied' });
    expect(out.draft.rest?.durationMs).toBe(50_000);
  });

  it('skips and re-weighs the current plan lift', () => {
    const d = planDraft();
    const weighed = applyLiveCommands(d, [setWeightCmd(1, 'db-bench', 45)], ctx);
    expect(resultOf(weighed, 1)).toEqual({ status: 'applied' });
    expect(weighed.draft.exercises['db-bench' as SlotId].weightText).toBe('45');
    const skipped = applyLiveCommands(d, [skipCmd(2, 'db-bench')], ctx);
    expect(resultOf(skipped, 2)).toEqual({ status: 'applied' });
    expect(skipped.draft.exercises['db-bench' as SlotId].skippedForSession).toBe(true);
  });

  it('add_lift refuses a lift already in the day and a built-in slot id, and adds another catalogue lift', () => {
    const d = planDraft();
    const out = applyLiveCommands(d, [addLiftCmd(1, 'glute-bridge'), addLiftCmd(2, 'chest-press'), addLiftCmd(3, 'db-lateral-raise')], ctx);
    expect(resultOf(out, 1)).toEqual({ status: 'refused', refusal: 'changed' });
    expect(resultOf(out, 2)).toEqual({ status: 'refused', refusal: 'changed' });
    expect(resultOf(out, 3)).toEqual({ status: 'applied' });
    expect(out.draft.added?.map((a) => a.id)).toEqual(['db-lateral-raise']);
  });
});
