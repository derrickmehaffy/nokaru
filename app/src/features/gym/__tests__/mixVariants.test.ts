/**
 * Mixed variants within a slot (owner feedback 2026-12-16: one set of seated leg curls, one lying).
 * Each set of a plan slot can be done as another of the slot's variants; the slot still counts as one
 * lift, and each set saves (swapId), reloads and shows in history as the variant done.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import { lastWeights, listSessions, saveSession, type LastWeight } from '../data';
import {
  carryVariantToNext,
  chooseVariant,
  createDraft,
  lastDoneVariant,
  setsLeft,
  slotVariants,
  tickSet,
  toSessionInput,
  upgradeDraft,
  variantOfSet,
  type GymDraft,
  type SlotDraft,
} from '../draft';
import type { SlotId } from '../library';
import { buildReview } from '../review';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const gymRow = (equipment: object) =>
  ({ clientId: 'g1', documentId: null, name: 'Downtown', equipment }) as unknown as Parameters<typeof createDraft>[0]['gym'];
const draft = (): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: gymRow(PRESETS['big-box']), lastUsed: NO_LAST_USED, last: {} });
const SLOT: SlotId = 'seated-leg-curl';
const last = (weight: number): LastWeight => ({ weight, unit: 'lb', reps: [10], sequenceNo: 1, sets: [], previousTop: null });
const working = (x: SlotDraft) => x.sets.map((s, i) => [s, i] as const).filter(([s]) => !s.warmup).map(([, i]) => i);
/** Tick set `i` of the slot as a tap does: what was shown is lifted, then the next set takes the variant. */
const tick = (d: GymDraft, i: number, lifted: number, lastW: Record<string, LastWeight> = {}): GymDraft => {
  const x = d.exercises[SLOT];
  const ticked = { ...x, sets: tickSet(x.sets, i, T + i, lifted) };
  return { ...d, exercises: { ...d.exercises, [SLOT]: carryVariantToNext(ticked, lastW) } };
};
const choose = (d: GymDraft, i: number, id: string, lastW: Record<string, LastWeight> = {}): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [SLOT]: chooseVariant(d.exercises[SLOT], i, id, lastW) },
});

describe('slotVariants', () => {
  it("the leg curl's variants at a big-box gym: seated, lying, and its other plan swaps the gym can do", () => {
    const v = slotVariants(draft(), SLOT);
    expect(v.slice(0, 2)).toEqual(['seated-leg-curl', 'lying-leg-curl']);
    expect(v.length).toBeGreaterThanOrEqual(2);
  });
});

describe('a mixed slot', () => {
  it('set 1 seated, set 2 lying: each set saves as the variant done; sets left and the slot count are unchanged', () => {
    let d = draft();
    const [s1, s2] = working(d.exercises[SLOT]);
    const leftBefore = setsLeft(d);
    d = tick(d, s1, 60);
    expect(variantOfSet(d.exercises[SLOT], s2)).toBe('seated-leg-curl');
    d = choose(d, s2, 'lying-leg-curl', { 'lying-leg-curl': last(45) });
    // Its weight follows lying's own history
    expect(d.exercises[SLOT].sets[s2]).toMatchObject({ variant: 'lying-leg-curl', adjusted: true });
    expect(d.exercises[SLOT].sets[s2].weight).toBeGreaterThan(0);
    // Choosing a variant never changes the count
    expect(setsLeft(d)).toBe(leftBefore - 1);
    expect(d.exercises[SLOT].sets).toHaveLength(draft().exercises[SLOT].sets.length);
    d = tick(d, s2, 45);
    expect(setsLeft(d)).toBe(leftBefore - 2);
    const saved = toSessionInput(d, T).sets.filter((x) => x.exerciseId === SLOT && !x.warmup && x.done);
    expect(saved.map((x) => x.swapId ?? x.exerciseId)).toEqual(['seated-leg-curl', 'lying-leg-curl']);
    // The main variant saves with no swapId, as before
    expect(saved[0].swapId).toBeUndefined();
  });

  it('the next set takes the last variant used (with its weight), until another is chosen', () => {
    let d = draft();
    const [s1, s2, s3] = working(d.exercises[SLOT]);
    d = choose(d, s1, 'lying-leg-curl', { 'lying-leg-curl': last(40) });
    d = tick(d, s1, 40);
    expect(lastDoneVariant(d.exercises[SLOT])).toBe('lying-leg-curl');
    expect(d.exercises[SLOT].sets[s2]).toMatchObject({ variant: 'lying-leg-curl', weight: 40 });
    if (s3 !== undefined) {
      d = choose(d, s2, 'seated-leg-curl');
      // Back to the lift after lying: it sticks (not the last one used), and saves as the lift
      expect(variantOfSet(d.exercises[SLOT], s2)).toBe('seated-leg-curl');
      d = tick(d, s2, 60);
      const saved = toSessionInput(d, T).sets.filter((x) => x.exerciseId === SLOT && x.done && !x.warmup);
      expect(saved.map((x) => x.swapId ?? x.exerciseId)).toEqual(['lying-leg-curl', 'seated-leg-curl']);
      expect(saved[1].swapId).toBeUndefined();
    }
  });

  it('a done set and a warm-up never change variant', () => {
    let d = draft();
    const [s1] = working(d.exercises[SLOT]);
    d = tick(d, s1, 60);
    const before = d.exercises[SLOT];
    expect(chooseVariant(before, s1, 'lying-leg-curl')).toBe(before);
  });

  it('reloads with each set variant (the stored draft), and a bad variant is dropped, not the draft', () => {
    let d = draft();
    const [s1, s2] = working(d.exercises[SLOT]);
    d = tick(d, s1, 60);
    d = choose(d, s2, 'lying-leg-curl', { 'lying-leg-curl': last(45) });
    const back = upgradeDraft(JSON.parse(JSON.stringify(d)))!;
    expect(back.exercises[SLOT].sets[s2].variant).toBe('lying-leg-curl');
    const bad = JSON.parse(JSON.stringify(d));
    bad.exercises[SLOT].sets[s2].variant = 42;
    const cleaned = upgradeDraft(bad)!;
    expect(cleaned).not.toBeNull();
    expect(cleaned.exercises[SLOT].sets[s2].variant).toBeUndefined();
  });

  it('an old draft without per-set variants loads and saves as before', () => {
    const d = draft();
    const back = upgradeDraft(JSON.parse(JSON.stringify(d)))!;
    expect(back.exercises[SLOT].sets.every((s) => s.variant === undefined)).toBe(true);
    expect(toSessionInput(back, T)).toEqual(toSessionInput(d, T));
  });
});

describe('the review', () => {
  const row = (sets: ReturnType<typeof toSessionInput>['sets']) => ({
    clientId: UUID,
    localDate: '2026-11-29',
    sequenceNo: 4,
    startedAt: '2026-11-29T17:00:00.000Z',
    endedAt: '2026-11-29T18:00:00.000Z',
    sets,
    cardio: [],
  });

  it('one item for the slot, named for both, each set saying its own variant', () => {
    let d = draft();
    const [s1, s2] = working(d.exercises[SLOT]);
    d = tick(d, s1, 60);
    d = choose(d, s2, 'lying-leg-curl', { 'lying-leg-curl': last(45) });
    d = tick(d, s2, 45);
    const r = buildReview(row(toSessionInput(d, T).sets) as never);
    const items = r.items.filter((i) => i.kind === 'exercise' && i.slot === SLOT);
    expect(items).toHaveLength(1);
    const it0 = items[0] as { name: string; sets: { label: string }[]; done: number; swappedFrom: string | null };
    expect(it0.name).toBe('Seated leg curl + Lying leg curl');
    expect(it0.swappedFrom).toBeNull();
    expect(it0.done).toBe(2);
    const labels = it0.sets.map((x) => x.label);
    expect(labels.some((l) => l.endsWith('· Seated leg curl'))).toBe(true);
    expect(labels.some((l) => l.endsWith('· Lying leg curl'))).toBe(true);
  });

  it('a session saved before (one variant) reads as before', () => {
    const d = tick(draft(), working(draft().exercises[SLOT])[0], 60);
    const r = buildReview(row(toSessionInput(d, T).sets) as never);
    const it0 = r.items.find((i) => i.kind === 'exercise' && i.slot === SLOT) as { name: string; sets: { label: string }[] };
    expect(it0.name).toBe('Seated leg curl');
    expect(it0.sets.every((x) => !x.label.includes('·'))).toBe(true);
  });
});

describe('saved and synced (the outbox op) and the next session', () => {
  it('the saved session keeps each set variant, and each variant pre-fills from its own sets next time', () => {
    const db = createMemoryDb();
    let d = draft();
    const [s1, s2] = working(d.exercises[SLOT]);
    d = { ...d, exercises: { ...d.exercises, [SLOT]: { ...d.exercises[SLOT], weightText: '60' } } };
    d = tick(d, s1, 60);
    d = choose(d, s2, 'lying-leg-curl', { 'lying-leg-curl': last(45) });
    d = tick(d, s2, 45);
    saveSession(db, toSessionInput(d, T));
    const row = listSessions(db)[0];
    const done = row.sets.filter((x) => x.exerciseId === SLOT && x.done && !x.warmup);
    expect(done.map((x) => [x.swapId ?? x.exerciseId, x.weight])).toEqual([
      ['seated-leg-curl', 60],
      ['lying-leg-curl', 45],
    ]);
    const w = lastWeights(db);
    expect(w['seated-leg-curl']?.weight).toBe(60);
    expect(w['lying-leg-curl']?.weight).toBe(45);
  });
});
