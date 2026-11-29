/**
 * H1, the swap sheet's rules (brief §3.3): the options the frozen snapshot allows, Busy
 * (session-only), Not at this gym (edits the snapshot and re-selects), and Skip.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import type { LastWeight } from '../data';
import { changeGym, createDraft, possibleSlots, setsLeft, toSessionInput, type GymDraft } from '../draft';
import type { SlotId } from '../library';
import { familiesToAsk, notHere, pickBusy, skipForSession, swapOptions, swapTo } from '../swap';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;

const gymRow = (equipment: object) =>
  ({ clientId: 'g1', documentId: null, name: 'Hotel', equipment }) as unknown as Parameters<typeof createDraft>[0]['gym'];
const draft = (equipment: object = PRESETS['big-box']): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: gymRow(equipment), lastUsed: NO_LAST_USED, last: {} });
const tick = (d: GymDraft, slot: SlotId): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true })) } },
});
const last = (weight: number): LastWeight => ({ weight, unit: 'lb', reps: [10], sequenceNo: 1, sets: [], previousTop: null });

describe('swapOptions', () => {
  it("options are the slot's candidates the snapshot allows, minus the current one, in library order", () => {
    const d = draft();
    expect(swapOptions(d, 'shoulder-press').map((o) => o.id)).toEqual(['db-shoulder-press', 'high-incline-db-press', 'standing-db-press']);
    // Big-box has no bands: the band row and band pulldown aren't offered.
    expect(swapOptions(d, 'lat-pulldown').map((o) => o.id)).toEqual(['assisted-pullup', 'cable-pulldown-1arm', 'db-pullover']);
    // On a swap, the machine is an option again, first.
    const swapped = swapTo(d, 'leg-press', 'goblet-squat');
    expect(swapOptions(swapped, 'leg-press').map((o) => o.id)).toEqual(['leg-press', 'box-squat-bw']);
    // The hotel's flat bench: only the standing press for the shoulders.
    expect(swapOptions(draft(PRESETS.hotel), 'shoulder-press').map((o) => o.id)).toEqual([]);
  });
});

describe('pickBusy', () => {
  it('adds the current exercise to the busy list and takes the tapped option, keeping the sets', () => {
    const d = draft();
    const next = pickBusy(d, 'leg-press', 'box-squat-bw', { 'box-squat-bw': last(0) });
    expect(next.busy).toEqual(['leg-press']);
    expect(next.exercises['leg-press']).toMatchObject({ exercise: 'box-squat-bw', status: 'swap', weightText: '0' });
    expect(next.exercises['leg-press'].sets).toEqual(d.exercises['leg-press'].sets);
    // Nothing else moved.
    expect(next.exercises['chest-press']).toBe(d.exercises['chest-press']);
  });

  it('taking an exercise that was busy earlier says it is free now', () => {
    const d = pickBusy(draft(), 'leg-press', 'goblet-squat');
    const back = pickBusy(d, 'leg-press', 'leg-press');
    expect(back.busy).toEqual(['goblet-squat']);
    expect(back.exercises['leg-press']).toMatchObject({ exercise: 'leg-press', status: 'main' });
  });
});

describe('notHere', () => {
  it('edits the snapshot and re-picks the slot without the family', () => {
    const d = swapTo(draft(PRESETS.hotel), 'chest-press', 'db-bench');
    const next = notHere(d, 'chest-press', 'dumbbells');
    expect(next.equipment).not.toHaveProperty('dumbbells');
    expect(next.equipment).toHaveProperty('bench');
    expect(next.exercises['chest-press'].exercise).toBe('incline-pushup');
  });

  it('re-selects later slots that needed that family and leaves logged slots alone', () => {
    let d = draft(PRESETS.hotel);
    expect(d.exercises['seated-row'].exercise).toBe('db-row');
    d = tick(d, 'leg-press'); // goblet squat, logged
    const next = notHere(d, 'chest-press', 'dumbbells', {});
    expect(next.exercises['leg-press'].exercise).toBe('goblet-squat');
    expect(next.exercises['seated-row']).toMatchObject({ exercise: null, status: 'skip', sets: [] });
    expect(next.exercises['seated-leg-curl'].exercise).toBe('glute-bridge');
  });

  it('a slot skipped for this session stays skipped', () => {
    const d = skipForSession(draft(PRESETS.hotel), 'seated-row');
    expect(notHere(d, 'chest-press', 'dumbbells').exercises['seated-row'].skippedForSession).toBe(true);
  });
});

describe('familiesToAsk', () => {
  it('lists the families the current exercise needs that the snapshot has', () => {
    const d = draft(PRESETS.hotel);
    expect(familiesToAsk(d, 'chest-press')).toEqual(['dumbbells', 'bench']);
    expect(familiesToAsk(draft(), 'leg-press')).toEqual(['leg-press']);
    // A floor exercise needs nothing that could be missing.
    expect(familiesToAsk(swapTo(draft(), 'chest-press', 'incline-pushup'), 'chest-press')).toEqual([]);
  });
});

describe('skipForSession', () => {
  it("marks the slot skipped for this session only, and it isn't counted", () => {
    const d = draft();
    const before = setsLeft(d);
    const next = skipForSession(d, 'leg-press');
    expect(next.exercises['leg-press']).toMatchObject({ exercise: null, status: 'allBusy', skippedForSession: true, sets: [] });
    expect(possibleSlots(next)).not.toContain('leg-press');
    expect(setsLeft(next)).toBe(before - d.exercises['leg-press'].sets.filter((s) => !s.warmup).length);
    expect(toSessionInput(next, T).sets.some((s) => s.exerciseId === 'leg-press')).toBe(false);
  });
});

describe('a slot with a done set never changes (review, PM option b)', () => {
  const logged = () => {
    const d = swapTo(draft(PRESETS.hotel), 'chest-press', 'db-bench');
    const e = d.exercises['chest-press'];
    return {
      ...d,
      exercises: { ...d.exercises, 'chest-press': { ...e, weightText: '40', sets: e.sets.map((x, i) => (i === 0 ? { ...x, done: true } : x)) } },
    };
  };

  it('no options, and swapTo, pickBusy and Skip leave it as it is', () => {
    const d = logged();
    expect(swapOptions(d, 'chest-press')).toEqual([]);
    expect(swapTo(d, 'chest-press', 'incline-pushup', { 'incline-pushup': last(0) })).toBe(d);
    expect(pickBusy(d, 'chest-press', 'incline-pushup')).toBe(d);
    expect(skipForSession(d, 'chest-press')).toBe(d);
  });

  it("Not here on its own family: the snapshot loses it, the slot stays on what was done", () => {
    const d = logged();
    const next = notHere(d, 'chest-press', 'dumbbells', { 'incline-pushup': last(0) });
    expect(next.equipment).not.toHaveProperty('dumbbells');
    expect(next.exercises['chest-press']).toEqual(d.exercises['chest-press']);
    // An unlogged slot that needed it still moves.
    expect(next.exercises['seated-row']).toMatchObject({ exercise: null, status: 'skip' });
  });

  it('a gym change never re-picks it', () => {
    const d = logged();
    const next = changeGym(d, { gym: null, lastUsed: NO_LAST_USED, last: {} });
    expect(next.exercises['chest-press']).toBe(d.exercises['chest-press']);
    expect(next.exercises['leg-press'].exercise).toBe('leg-press');
    const saved = toSessionInput(next, T).sets.filter((x) => x.exerciseId === 'chest-press');
    expect(saved.every((x) => x.swapId === 'db-bench' && x.weight === 40)).toBe(true);
  });
});
