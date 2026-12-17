/**
 * QA 2 on 1.9.1 (#810's smoke): a barbell bench swapped in with no history started blank, and +5
 * gave "5 lb with the bar", below the empty bar. A barbell lift's total starts at the empty bar
 * (45 lb / 20 kg, the slot's unit) and its stepper never goes below it. The rack's "Not sure" about
 * safeties is stored as unset (not No), and still asks the rack question.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import { setAttr, toggleFamily } from '@/features/gyms/equipment';
import { createDraft, prefill, type GymDraft } from '../draft';
import type { LastWeight } from '../data';
import type { SlotId } from '../library';
import { safetiesGated } from '../liftPicker';
import { stepWeight, MAX_WEIGHT } from '../plan';
import { catalogueSwapsFor, swapToCatalogue } from '../swap';
import { EMPTY_BAR, emptyBarWeight } from '../weightBasis';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const gymRow = (equipment: object) =>
  ({ clientId: 'g1', documentId: null, name: 'Downtown', equipment }) as unknown as Parameters<typeof createDraft>[0]['gym'];
const barbellGym = (rack: object) => ({ ...PRESETS['big-box'], barbell: {}, rack });
const draft = (equipment: object): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: gymRow(equipment), lastUsed: NO_LAST_USED, last: {} });
const lastAt = (weight: number, unit: 'lb' | 'kg'): LastWeight => ({ weight, unit, reps: [10, 10], sequenceNo: 3, sets: [], previousTop: null });

describe('the empty bar', () => {
  it('is 45 lb / 20 kg for a lift that needs a barbell; nothing for other lifts or EZ / Smith bars', () => {
    expect(EMPTY_BAR).toEqual({ lb: 45, kg: 20 });
    expect(emptyBarWeight('barbell-bench-press', 'lb')).toBe(45);
    expect(emptyBarWeight('barbell-bench-press', 'kg')).toBe(20);
    expect(emptyBarWeight('barbell-back-squat', 'lb')).toBe(45);
    for (const id of ['chest-press', 'db-bench', 'leg-press', 'pushup']) expect(emptyBarWeight(id, 'lb')).toBe(0);
    expect(emptyBarWeight(null, 'lb')).toBe(0);
    expect(emptyBarWeight(undefined, 'kg')).toBe(0);
  });

  it('a barbell lift with no history pre-fills the empty bar in the given unit; history wins; others stay blank', () => {
    expect(prefill({}, 'barbell-bench-press', false, 'lb')).toEqual({ weightText: '45', unit: 'lb' });
    expect(prefill({}, 'barbell-bench-press', false, 'kg')).toEqual({ weightText: '20', unit: 'kg' });
    expect(prefill({}, 'barbell-bench-press')).toEqual({ weightText: '45', unit: 'lb' });
    expect(prefill({ 'barbell-bench-press': lastAt(65, 'lb') }, 'barbell-bench-press', true, 'kg').weightText).toBe('65');
    expect(prefill({}, 'chest-press', false, 'lb')).toEqual({ weightText: '', unit: null });
  });

  it('swapping chest press for the barbell bench with no history starts at the bar, in the slot unit', () => {
    const d = draft(barbellGym({ safeties: true }));
    expect(swapToCatalogue(d, 'chest-press', 'barbell-bench-press', false).exercises['chest-press']).toMatchObject({ weightText: '45', unit: 'lb' });
    const kg: GymDraft = { ...d, exercises: { ...d.exercises, 'chest-press': { ...d.exercises['chest-press'], unit: 'kg' } } };
    expect(swapToCatalogue(kg, 'chest-press', 'barbell-bench-press', false).exercises['chest-press']).toMatchObject({ weightText: '20', unit: 'kg' });
  });

  it('the stepper floors at the bar: from blank +5 is 45, never 5; down from the bar stays at the bar', () => {
    expect(stepWeight(0, 1, 'lb', MAX_WEIGHT, 45)).toBe(45);
    expect(stepWeight(45, -1, 'lb', MAX_WEIGHT, 45)).toBe(45);
    expect(stepWeight(45, 1, 'lb', MAX_WEIGHT, 45)).toBe(50);
    expect(stepWeight(50, -1, 'lb', MAX_WEIGHT, 45)).toBe(45);
    expect(stepWeight(0, 1, 'kg', MAX_WEIGHT, 20)).toBe(20);
    expect(stepWeight(20, -1, 'kg', MAX_WEIGHT, 20)).toBe(20);
    // No floor (not a barbell lift): as before
    expect(stepWeight(0, 1, 'lb', MAX_WEIGHT)).toBe(5);
    expect(stepWeight(5, -1, 'lb', MAX_WEIGHT)).toBe(0);
  });
});

describe('rack safeties: Not sure', () => {
  it('is stored unset, from a new rack, Yes or No', () => {
    expect(toggleFamily({}, 'rack', true, null).rack).toEqual({});
    expect(setAttr({ rack: { safeties: true } }, 'rack', 'notSure', null).rack).toEqual({});
    expect(setAttr({ rack: { safeties: false } }, 'rack', 'notSure', null).rack).toEqual({});
  });

  it('still asks the rack question before the barbell bench or back squat, as No does; only Yes skips it', () => {
    for (const id of ['barbell-bench-press', 'barbell-back-squat']) {
      expect(safetiesGated(barbellGym({}), id)).toBe(true);
      expect(safetiesGated(barbellGym({ safeties: false }), id)).toBe(true);
      expect(safetiesGated(barbellGym({ safeties: true }), id)).toBe(false);
    }
    // The swap still offers the barbell bench at a gym whose rack is Not sure (the sheet asks first)
    expect(catalogueSwapsFor(draft(barbellGym({})), 'chest-press').map((l) => l.id)).toContain('barbell-bench-press');
  });
});
