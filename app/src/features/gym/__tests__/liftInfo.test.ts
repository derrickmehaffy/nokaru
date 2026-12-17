/**
 * The catalogue as the gym screens read it (lift library, docs/contracts/gym.md "Lift library"):
 * liftInfo for every catalogue lift, liftName for any exercise id.
 */
import { BODY_AREAS, isCatalogLift, SLOTS } from '@nokaru/shared';

import { ALL_LIFTS, exerciseInfo, liftInfo, liftName } from '../library';

describe('liftInfo', () => {
  it('a lift only the catalogue has: its body area, the barbell tier note, no plan slot', () => {
    const d = liftInfo('barbell-deadlift')!;
    expect(d.name).toBe('Deadlift (barbell)');
    expect(d.bodyArea).toBe('glutes-hips');
    expect(d.tierNote).toBe('tierNotes.barbell-compound');
    expect(d.slot).toBeNull();
    expect(d.cues.length).toBeGreaterThan(0);
    expect(d.equipmentFamily).toContain('barbell');
  });

  it("a plan slot's lift and a swap name their slot", () => {
    expect(liftInfo('leg-press')?.slot).toBe('leg-press');
    expect(liftInfo('goblet-squat')?.slot).toBe('leg-press');
  });

  it('null for an id the catalogue lacks', () => {
    expect(liftInfo('nope')).toBeNull();
  });

  it('every catalogue lift is listed once, with a known body area and a rep range', () => {
    const ids = ALL_LIFTS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(100);
    for (const l of ALL_LIFTS) {
      expect(isCatalogLift(l.id)).toBe(true);
      expect(BODY_AREAS).toContain(l.bodyArea);
      expect(l.repRange[0]).toBeLessThanOrEqual(l.repRange[1]);
    }
  });

  it('every plan slot is in the catalogue', () => {
    for (const slot of SLOTS) expect(liftInfo(slot)?.slot).toBe(slot);
  });
});

describe('liftName', () => {
  it("the plan's name first, then the catalogue's, then the id", () => {
    expect(liftName('leg-press')).toBe(exerciseInfo('leg-press')!.name);
    expect(liftName('barbell-deadlift')).toBe('Deadlift (barbell)');
    expect(liftName('nope')).toBe('nope');
  });
});
