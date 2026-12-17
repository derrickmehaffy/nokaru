/**
 * Swaps from the lift library (the PM, 2026-12-16: the owner couldn't swap Chest press for a barbell
 * bench press). After the slot's own swaps, catalogue lifts for the same movement and body area as
 * the slot's main lift, that this gym can do; one that needs a rack with safeties when the gym has
 * a rack (the sheet asks first). Picked, it's a swap like any other.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import { createDraft, slotName, toSessionInput, type GymDraft } from '../draft';
import { swapInfo, type SlotId } from '../library';
import { catalogueSwapsFor, swapToCatalogue } from '../swap';

const UUID = '00000000-0000-4000-8000-000000000001';
const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const gymRow = (equipment: object) =>
  ({ clientId: 'g1', documentId: null, name: 'Downtown', equipment }) as unknown as Parameters<typeof createDraft>[0]['gym'];
const draft = (equipment: object = PRESETS['big-box']): GymDraft =>
  createDraft({ clientId: UUID, sequenceNo: 4, localDate: '2026-11-29', now: T, gym: gymRow(equipment), lastUsed: NO_LAST_USED, last: {} });
const barbellGym = (rack: object | null) => ({ ...PRESETS['big-box'], barbell: {}, ...(rack ? { rack } : {}) });
const ids = (d: GymDraft, slot: SlotId) => catalogueSwapsFor(d, slot).map((l) => l.id);

describe('catalogueSwapsFor', () => {
  it('chest press with a barbell and a rack lists Bench press (barbell), whatever the rack says about safeties', () => {
    expect(ids(draft(barbellGym({ safeties: true })), 'chest-press')).toContain('barbell-bench-press');
    expect(ids(draft(barbellGym({ safeties: false })), 'chest-press')).toContain('barbell-bench-press');
  });

  it('no rack, or no barbell: no barbell bench', () => {
    expect(ids(draft(barbellGym(null)), 'chest-press')).not.toContain('barbell-bench-press');
    expect(ids(draft({ ...PRESETS['big-box'], rack: { safeties: true } }), 'chest-press')).not.toContain('barbell-bench-press');
    expect(ids(draft(), 'chest-press')).not.toContain('barbell-bench-press');
  });

  it('same movement and body area only: never the plan lifts, the slot own swaps, or rear-shoulder pulls under the row', () => {
    const d = draft(barbellGym({ safeties: true }));
    const row = ids(d, 'seated-row');
    expect(row).not.toContain('face-pull');
    expect(row).not.toContain('band-pull-apart');
    for (const slot of SLOTS as readonly SlotId[]) {
      for (const id of ids(d, slot)) {
        expect(SLOTS as readonly string[]).not.toContain(id);
        expect(['db-bench', 'incline-pushup', 'goblet-squat', 'db-row']).not.toContain(id);
      }
    }
    expect(ids(d, 'chest-press')).not.toContain('barbell-overhead-press');
  });

  it('a lift already in today session is not offered again, and a slot with a done set offers none', () => {
    const d = draft(barbellGym({ safeties: true }));
    const swapped = swapToCatalogue(d, 'chest-press', 'barbell-bench-press', false);
    expect(ids(swapped, 'chest-press')).not.toContain('barbell-bench-press');
    const done = {
      ...d,
      exercises: { ...d.exercises, 'chest-press': { ...d.exercises['chest-press'], sets: d.exercises['chest-press'].sets.map((s) => ({ ...s, done: true })) } },
    };
    expect(ids(done, 'chest-press')).toEqual([]);
  });
});

describe('swapToCatalogue', () => {
  it('a swap like any other: the slot keeps its sets, named and saved as the lift', () => {
    const d = draft(barbellGym({ safeties: true }));
    const next = swapToCatalogue(d, 'chest-press', 'barbell-bench-press', false);
    expect(next.exercises['chest-press']).toMatchObject({ exercise: 'barbell-bench-press', status: 'swap' });
    expect(next.exercises['chest-press'].sets).toHaveLength(d.exercises['chest-press'].sets.length);
    expect(slotName(next, 'chest-press')).toBe('Bench press (barbell)');
    const ticked = {
      ...next,
      exercises: { ...next.exercises, 'chest-press': { ...next.exercises['chest-press'], sets: next.exercises['chest-press'].sets.map((s) => ({ ...s, done: true, reps: 8 })) } },
    };
    const saved = toSessionInput(ticked, T).sets.filter((s) => s.exerciseId === 'chest-press');
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every((s) => s.swapId === 'barbell-bench-press')).toBe(true);
  });

  it('Busy right now puts the current exercise on the busy list; Not at this gym does not', () => {
    const d = draft(barbellGym({ safeties: true }));
    expect(swapToCatalogue(d, 'chest-press', 'barbell-bench-press', true).busy).toEqual(['chest-press']);
    expect(swapToCatalogue(d, 'chest-press', 'barbell-bench-press', false).busy).toEqual([]);
  });
});

describe('swapInfo', () => {
  it("a catalogue lift in a slot's place: its own name and cues, the slot's rep range and warm-up", () => {
    const info = swapInfo('barbell-bench-press', 'chest-press')!;
    const main = swapInfo('chest-press', 'chest-press')!;
    expect(info).toMatchObject({ id: 'barbell-bench-press', slot: 'chest-press', isMain: false, name: 'Bench press (barbell)' });
    expect(info.repRange).toEqual(main.repRange);
    expect(info.warmupSet).toBe(main.warmupSet);
    // The plan's own swap is still the plan's
    expect(swapInfo('db-bench', 'chest-press')!.slot).toBe('chest-press');
    expect(swapInfo('not-a-lift', 'chest-press')).toBeNull();
  });
});
