/**
 * The assisted dip (owner feedback, 2026-12-30; gym.md "Equipment families"): a catalogue lift on
 * the same assisted pull-up/dip machine as the assisted pull-up, so its weight is help, it needs that
 * machine's family, and it can be grouped with the assisted pull-up as a superset.
 */
import { EQUIPMENT_DATA, PLAN_TEMPLATES, SLOTS, canDo, catalogEntry, exerciseLoad, isCatalogLift, isPlanLift, isWarmupTemplateLift, muscleMapFor, needsRackSafeties } from '../../src/shared/gym';
import { libraryName } from '../../src/lib/mcp-live';
import { SessionSupersets, pruneSupersets } from '../../src/shared/schemas';

const ID = 'assisted-dip';

describe('the assisted dip', () => {
  it('is a catalogue lift on the assisted pull-up/dip machine, with help as its weight', () => {
    expect(isCatalogLift(ID)).toBe(true);
    expect(isPlanLift(ID)).toBe(true);
    expect(libraryName(ID)).toBe('Assisted dip machine');
    expect(exerciseLoad(ID)).toBe('assisted');
    expect(exerciseLoad(ID)).toBe(exerciseLoad('assisted-pullup'));
    expect(catalogEntry(ID)).toMatchObject({ id: ID, equipment: 'assisted pull-up/dip machine', equipmentFamily: ['assisted-pullup'], bodyArea: 'chest', warmupSet: false, imageId: ID });
    expect(catalogEntry(ID)?.cues[0]).toBe('More counterweight makes it easier.');
    expect(muscleMapFor(ID)).toEqual({ primary: ['chest', 'triceps'], secondary: ['front_shoulders'] });
    expect(needsRackSafeties(ID)).toBe(false);
  });

  it('needs the same machine as the assisted pull-up, and nothing else', () => {
    expect((EQUIPMENT_DATA.requirements as Record<string, unknown>)[ID]).toEqual([['assisted-pullup', {}]]);
    expect(canDo({ 'assisted-pullup': {} }, ID)).toBe(true);
    expect(canDo({ 'assisted-pullup': {} }, 'assisted-pullup')).toBe(true);
    expect(canDo({ 'dip-station': {} }, ID)).toBe(false);
    expect(canDo({}, ID)).toBe(false);
  });

  it('is never picked for the user: in no slot’s candidates and no template', () => {
    expect(SLOTS).not.toContain(ID);
    expect(JSON.stringify(EQUIPMENT_DATA.slotCandidates)).not.toContain(`"${ID}"`);
    expect(JSON.stringify(PLAN_TEMPLATES)).not.toContain(`"${ID}"`);
  });

  it('gets no saved warm-up (only external-load lifts do)', () => {
    expect(isWarmupTemplateLift(ID)).toBe(false);
  });

  it('pairs with the assisted pull-up as a session superset', () => {
    const groups = [{ exerciseIds: ['assisted-pullup', ID] }];
    expect(SessionSupersets.safeParse(groups).success).toBe(true);
    const set = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex, warmup: false, weight: 30, unit: 'kg', reps: 6, done: true });
    expect(pruneSupersets(groups, [set('assisted-pullup', 0), set(ID, 0), set('assisted-pullup', 1), set(ID, 1)])).toEqual(groups);
  });
});
