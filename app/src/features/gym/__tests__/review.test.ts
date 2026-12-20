/**
 * The gym session review's model (review.ts): built from the saved row only. Program order,
 * weight × reps in the unit entered, swaps, skipped slots, cardio and the totals line.
 */
import { SLOTS } from '@nokaru/shared';

import { candidatesFor, exerciseInfo } from '../library';
import { buildReview, clockLabel, historyRowText, sessionMinutes, totalsLine } from '../review';
import type { WorkoutSet } from '../schema';

const [A, B, C, D, E, F] = SLOTS;
const name = (id: string) => exerciseInfo(id)!.name;
const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});
const row = (sets: WorkoutSet[], o: Partial<Parameters<typeof buildReview>[0]> = {}) => ({
  clientId: 'c1',
  localDate: '2026-12-02',
  sequenceNo: 4,
  startedAt: '2026-12-02T18:02:00.000-08:00',
  endedAt: '2026-12-02T18:54:20.000-08:00',
  sets,
  cardio: [
    { kind: 'finisher' as const, minutes: 8 },
    { kind: 'warmup' as const, minutes: 5 },
  ],
  ...o,
});

it('lists the slots in program order (sets saved out of order too), each set as weight × reps in its unit', () => {
  const swap = candidatesFor(B).find((e) => !e.isMain)!.id;
  const r = buildReview(
    row([
      set(C, 1, { weight: 70, reps: 12 }),
      set(A, 2, { reps: 9 }),
      set(A, 0, { warmup: true, weight: 45 }),
      set(A, 1),
      set(B, 1, { swapId: swap, weight: 25, unit: 'kg', reps: 11 }),
      set(B, 2, { swapId: swap, weight: 0, reps: 12 }),
      set(B, 3, { swapId: swap, reps: null, done: false }),
      set(D, 1, { weight: 92.5 }),
      set(E, 1),
    ]),
  );
  expect(r.items.map((i) => (i.kind === 'cardio' ? i.cardio : `${i.kind}:${i.slot}`))).toEqual([
    'warmup',
    `exercise:${A}`,
    `exercise:${B}`,
    `exercise:${C}`,
    `exercise:${D}`,
    `exercise:${E}`,
    `skipped:${F}`,
    'finisher',
  ]);
  const a = r.items[1];
  expect(a.kind === 'exercise' && a.sets.map((s) => `${s.label}: ${s.text}`)).toEqual([
    'Warm‑up: 45 lb × 10',
    'Set 1: 90 lb × 10',
    'Set 2: 90 lb × 9',
  ]);
  const b = r.items[2];
  expect(b.kind === 'exercise' && [b.name, b.swappedFrom, b.done, b.total]).toEqual([name(swap), name(B), 2, 3]);
  // A machine (or dumbbell) move ticked with no weight is "0 lb", never "BW" (QA on #216)
  expect(b.kind === 'exercise' && b.sets.map((s) => s.text)).toEqual(['55.1 lb (25 kg) × 11', '0 lb × 12', 'not done']);
  const d = r.items[4];
  expect(d.kind === 'exercise' && d.sets[0].text).toBe('92.5 lb × 10');
  expect(r.items[6]).toEqual({ kind: 'skipped', slot: F, name: name(F) });
  expect(r.minutes).toBe(52);
  expect(totalsLine(r)).toBe('5 of 6 exercises · 7 of 8 sets · 1 warm\u2011up · Warm‑up 5 min · Finisher 8 min');
  expect(historyRowText(r)).toBe('Gym session · 52 min · 7 sets');
});

it('a swap is marked only when the exercise differs from the slot; an exercise with no done set is not counted done', () => {
  const r = buildReview(row([set(A, 1, { swapId: A }), set(B, 1, { reps: null, done: false })]));
  const [a, b] = r.items.filter((i) => i.kind === 'exercise');
  expect(a.kind === 'exercise' && a.swappedFrom).toBeNull();
  expect(b.kind === 'exercise' && [b.done, b.total]).toEqual([0, 1]);
  expect(r.totals.exercisesDone).toBe(1);
});

it('a walk session (no sets) lists only its cardio, with no skipped slots', () => {
  const r = buildReview(row([], { cardio: [{ kind: 'incline_walk', minutes: 25 }] }));
  expect(r.walkOnly).toBe(true);
  expect(r.items).toEqual([{ kind: 'cardio', cardio: 'incline_walk', name: 'Incline walk', minutes: 25, enrichment: null }]);
  expect(totalsLine(r)).toBe('Incline walk 25 min');
  expect(historyRowText(r)).toBe('Incline walk · 52 min');
});

it('an unfinished session has no length; an unknown slot from a newer library still shows, after the known ones', () => {
  const r = buildReview(row([set('future-slot', 1), set(A, 1)], { endedAt: null }));
  expect(r.minutes).toBeNull();
  expect(sessionMinutes('2026-12-02T18:00:00Z', '2026-12-02T18:00:10Z')).toBe(1);
  const last = r.items.filter((i) => i.kind !== 'cardio').at(-1)!;
  expect(last.kind === 'exercise' && [last.slot, last.name]).toEqual(['future-slot', 'future-slot']);
  expect(historyRowText(r)).toBe('Gym session · 2 sets');
  expect(historyRowText(buildReview(row([set(A, 1)], { endedAt: null })))).toBe('Gym session · 1 set');
});

it('clock times follow the profile zone and the device clock', () => {
  expect(clockLabel('2026-12-03T02:02:00.000Z', 'America/Los_Angeles', true)).toBe('18:02');
  expect(clockLabel('2026-12-03T02:02:00.000Z', 'America/Los_Angeles', false)).toBe('6:02 PM');
});

it('BW only for a real bodyweight move; Band for a band move; help for the assisted machine (from the catalog)', () => {
  const text = (slot: string, swapId: string | undefined, o: Partial<WorkoutSet>) => {
    const r = buildReview(row([set(slot, 1, { ...(swapId ? { swapId } : {}), ...o })]));
    const e = r.items.find((i) => i.kind === 'exercise');
    return e?.kind === 'exercise' ? e.sets[0].text : null;
  };
  // Bodyweight swaps: the weight isn't shown at all
  expect(text('leg-press', 'box-squat-bw', { weight: 0, reps: 12 })).toBe('BW × 12');
  expect(text('chest-press', 'incline-pushup', { weight: 0, reps: 8 })).toBe('BW × 8');
  expect(text('seated-row', 'band-row', { weight: 0, reps: 15 })).toBe('Band × 15');
  // Assisted: the counterweight is help
  expect(text('lat-pulldown', 'assisted-pullup', { weight: 40, reps: 8 })).toBe('40 lb of help × 8');
  expect(text('lat-pulldown', 'assisted-pullup', { weight: 0, reps: 6 })).toBe('No help × 6');
  // Machines: the weight as entered, 0 included
  expect(text('leg-press', undefined, { weight: 0, reps: 10 })).toBe('0 lb × 10');
  expect(text('leg-press', undefined, { weight: 92.5, unit: 'kg', reps: 10 })).toBe('203.9 lb (92.5 kg) × 10');
});

it('each set is said in words for a screen reader (QA 2 on #926: never "9.1 kg (20 lb) × 10")', () => {
  const said = (slot: string, swapId: string | undefined, o: Partial<WorkoutSet>) => {
    const r = buildReview(row([set(slot, 1, { ...(swapId ? { swapId } : {}), ...o })]));
    const e = r.items.find((i) => i.kind === 'exercise');
    return e?.kind === 'exercise' ? e.sets[0].spoken : null;
  };
  expect(said('leg-press', undefined, { weight: 92.5, unit: 'kg', reps: 10 })).toBe('203.9 pounds, 92.5 kilograms, 10 reps');
  expect(said('leg-press', undefined, { weight: 0, reps: 1 })).toBe('0 pounds, 1 rep');
  expect(said('leg-press', 'box-squat-bw', { weight: 0, reps: 12 })).toBe('Bodyweight, 12 reps');
  expect(said('lat-pulldown', 'assisted-pullup', { weight: 40, reps: 8 })).toBe('40 pounds of help, 8 reps');
  expect(said('seated-row', 'band-row', { weight: 0, reps: 15 })).toBe('Band, 15 reps');
});

it('a bodyweight move with added weight says it ("BW + 10 lb × 10"); "Warm‑up" never breaks (QA)', () => {
  const r = buildReview(row([set('chest-press', 1, { swapId: 'incline-pushup', weight: 10, reps: 10 }), set('chest-press', 2, { swapId: 'incline-pushup', weight: 0, reps: 8 })]));
  const e = r.items.find((i) => i.kind === 'exercise');
  expect(e?.kind === 'exercise' && e.sets.map((s) => s.text)).toEqual(['BW + 10 lb × 10', 'BW × 8']);
  const w = buildReview(row([set('leg-press', 0, { warmup: true, weight: 45 })]));
  const x = w.items.find((i) => i.kind === 'exercise');
  // U+2011, a non-breaking hyphen: no line break inside the word at large text
  expect(x?.kind === 'exercise' && x.sets[0].label).toBe('Warm\u2011up');
  expect(totalsLine(w)).toContain('Warm\u2011up 5 min');
});

it('the History row ends with the session’s effort when it has one (P13), and says nothing when unrated', () => {
  expect(historyRowText(buildReview(row([set(A, 1)], { effort: 7 })))).toBe('Gym session · 52 min · 1 set · Effort 7');
  expect(historyRowText(buildReview(row([], { cardio: [{ kind: 'incline_walk', minutes: 25 }], effort: 3 })))).toBe('Incline walk · 52 min · Effort 3');
  // From another app: any whole 0–10 shows as it is, 0 included
  expect(historyRowText(buildReview(row([set(A, 1)], { effort: 0 })))).toBe('Gym session · 52 min · 1 set · Effort 0');
  expect(historyRowText(buildReview(row([set(A, 1)], { effort: 6 })))).toBe('Gym session · 52 min · 1 set · Effort 6');
  // Not rated (null or absent), or not a rating at all: no effort
  expect(historyRowText(buildReview(row([set(A, 1)], { effort: null })))).toBe('Gym session · 52 min · 1 set');
  expect(historyRowText(buildReview(row([set(A, 1)])))).toBe('Gym session · 52 min · 1 set');
  expect(historyRowText(buildReview(row([set(A, 1)], { effort: 11 })))).toBe('Gym session · 52 min · 1 set');
  expect(historyRowText(buildReview(row([set(A, 1)], { effort: 6.5 })))).toBe('Gym session · 52 min · 1 set');
});

it('a repeat lists only the lifts it repeats: the plan’s other slots are not "Skipped" (P14 phase 2)', () => {
  const r = buildReview(row([set(B, 1), set(B, 2)], { repeatOf: 'b0000000-0000-4000-8000-0000000000aa' }));
  expect(r.items.filter((i) => i.kind === 'skipped')).toEqual([]);
  expect(r.totals.exercisesTotal).toBe(1);
  expect(r.totals.exercisesDone).toBe(1);
  // A plan session with the same sets still shows the others as skipped
  const plan = buildReview(row([set(B, 1), set(B, 2)]));
  expect(plan.items.filter((i) => i.kind === 'skipped')).toHaveLength(SLOTS.length - 1);
  expect(plan.totals.exercisesTotal).toBe(SLOTS.length);
});

describe('a custom plan session (QA 2 on #871)', () => {
  it('lists its own lifts in saved (plan) order, never the built-in six', () => {
    const LEG = 'barbell-squat';
    const ROW = 'dumbbell-row';
    const r = buildReview(row([set(LEG, 1), set(LEG, 2), set(ROW, 1, { done: false, reps: null })], { planId: 'plan1' }));
    const lifts = r.items.filter((i) => i.kind !== 'cardio');
    expect(lifts.map((i) => [i.kind, i.slot])).toEqual([
      ['exercise', LEG],
      ['exercise', ROW],
    ]);
    for (const slot of SLOTS) expect(lifts.some((i) => i.slot === slot)).toBe(false);
  });

  it('a built-in session still lists the six, a missing one as Skipped', () => {
    const r = buildReview(row([set(A, 1)]));
    expect(r.items.filter((i) => i.kind === 'skipped')).toHaveLength(SLOTS.length - 1);
  });
});

it('#950: a set with an effort or a tag says so, on screen and in words', () => {
  const said = (o: Partial<WorkoutSet>) => {
    const r = buildReview(row([set('leg-press', 1, o)]));
    const e = r.items.find((i) => i.kind === 'exercise');
    return e?.kind === 'exercise' ? [e.sets[0].text, e.sets[0].spoken] : null;
  };
  expect(said({ weight: 90, reps: 10, effort: 'hard' })).toEqual(['90 lb × 10 · hard', '90 pounds, 10 reps, hard']);
  expect(said({ weight: 90, reps: 8, effort: 'ok', tag: 'drop' })).toEqual(['90 lb × 8 · OK · drop', '90 pounds, 8 reps, OK, drop set']);
  expect(said({ weight: 90, reps: 10 })).toEqual(['90 lb × 10', '90 pounds, 10 reps']);
});
