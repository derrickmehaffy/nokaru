/**
 * The plan tree's lift additions (docs/superpowers/specs/2026-12-17-lift-library-additions.md, the
 * table row left out by the PM), and the ab wheel's five conditions (PM and Security, 2026-12-17;
 * gym.md "Equipment families").
 */
import { EQUIPMENT_DATA, EXERCISE_LIBRARY, EquipmentProfile, PLAN_TEMPLATES, canDo, catalogEntry, isCatalogLift, needsRackSafeties } from '../../src/shared/gym';

const TIER = 'tierNotes.barbell-compound';
// [id, load, families, tier note, rack safeties]: Research's table
const ADDED: Array<[string, string, string[], string | undefined, boolean]> = [
  ['barbell-front-squat', 'external', ['barbell', 'rack'], TIER, true],
  ['close-grip-bench-press', 'external', ['barbell', 'bench', 'rack'], TIER, true],
  ['trap-bar-deadlift', 'external', ['trap-bar'], TIER, false],
  ['smith-incline-press', 'external', ['smith', 'bench'], undefined, false],
  ['incline-chest-press', 'external', ['incline-chest-press'], undefined, false],
  ['chest-supported-row', 'external', ['chest-supported-row'], undefined, false],
  ['hip-thrust-machine', 'external', ['hip-thrust'], undefined, false],
  ['landmine-press', 'external', ['barbell', 'landmine'], undefined, false],
  ['slider-leg-curl', 'bodyweight', [], undefined, false],
  ['hanging-leg-raise', 'bodyweight', ['pullup-bar'], undefined, false],
  ['ab-wheel-rollout', 'bodyweight', ['ab-wheel'], undefined, false],
];
const NEW_FAMILIES = ['trap-bar', 'landmine', 'incline-chest-press', 'chest-supported-row', 'hip-thrust', 'ab-wheel'];
const STOP_SIGNS = ['stop.cardiac', 'care.rhabdo', 'see.joint', 'note.statin'];
type Entry = { id: string; name: string; load: string; equipmentFamily: string[]; tierNote?: string; cues: string[]; stopSigns: string[]; imageId: string };

describe('the 11 added lifts', () => {
  it.each(ADDED)('%s: load %s, families %j, the tier note and rack gate as Research’s table', (id, load, families, tier, rack) => {
    const e = catalogEntry(id) as unknown as Entry | undefined;
    expect(e).toMatchObject({ id, load, equipmentFamily: families, imageId: id, stopSigns: STOP_SIGNS });
    expect(e?.tierNote).toBe(tier);
    expect(needsRackSafeties(id)).toBe(rack);
  });

  it('the table row is left out (PM: Nokaru doesn’t suggest improvised furniture)', () => {
    expect(isCatalogLift('table-row')).toBe(false);
    expect(EQUIPMENT_DATA.requirements).not.toHaveProperty('table-row');
  });

  it('the six new families are accepted in a gym, and each added lift is doable with its families', () => {
    expect(EquipmentProfile.safeParse(Object.fromEntries(NEW_FAMILIES.map((f) => [f, {}]))).success).toBe(true);
    expect(EquipmentProfile.safeParse({ 'trap-bar': { plates: true } }).success).toBe(false);
    for (const [id, , families] of ADDED) {
      const gym = Object.fromEntries(families.map((f) => [f, f === 'rack' ? { safeties: true } : f === 'bench' ? { adjustable: true } : {}]));
      expect([id, canDo(gym as never, id)]).toEqual([id, true]);
    }
    expect(Object.keys(EQUIPMENT_DATA.presets['big-box'])).toEqual(expect.arrayContaining(['trap-bar', 'landmine', 'incline-chest-press', 'chest-supported-row']));
    expect(EQUIPMENT_DATA.presets['big-box']).not.toHaveProperty('hip-thrust');
  });
});

describe('the ab wheel: Security’s five conditions', () => {
  const wheel = catalogEntry('ab-wheel-rollout') as unknown as Entry;
  const everything = JSON.stringify({ EXERCISE_LIBRARY, EQUIPMENT_DATA, PLAN_TEMPLATES });

  it('1. kneeling only: one lift, named so; no standing form, swap or progression anywhere in the data', () => {
    expect(wheel.name).toBe('Ab wheel rollout (kneeling)');
    const ids = EXERCISE_LIBRARY.catalog.map((c) => c.id).filter((id) => /wheel/.test(id));
    expect(ids).toEqual(['ab-wheel-rollout']);
    const swaps = JSON.stringify(EXERCISE_LIBRARY.exercises.map((x) => (x as { swaps?: unknown }).swaps ?? []));
    expect(swaps).not.toMatch(/wheel/i);
    expect(everything).not.toMatch(/stand\w*[^"]{0,40}wheel|wheel[^"]{0,40}stand/i);
  });

  it('2. body weight, so its "harder" step is reps or range; the short-roll cue', () => {
    expect(wheel.load).toBe('bodyweight');
    expect(wheel.cues).toContain('Start with a short roll and add a little range over weeks.');
  });

  it('3. never picked for the user: in no slot’s candidates and no template', () => {
    expect(JSON.stringify(EQUIPMENT_DATA.slotCandidates)).not.toMatch(/wheel/);
    for (const t of PLAN_TEMPLATES) expect([t.id, JSON.stringify(t.plan).includes('wheel')]).toEqual([t.id, false]);
  });

  it('4. the four usual stop signs, and the lower-back line', () => {
    expect(wheel.stopSigns).toEqual(STOP_SIGNS);
    expect(wheel.cues).toContain('Stop if you feel it in your lower back rather than your stomach.');
  });

  it('5. the home-dumbbells preset suggests the wheel; no other preset does', () => {
    const presets = EQUIPMENT_DATA.presets as Record<string, Record<string, unknown>>;
    expect(Object.entries(presets).filter(([, p]) => 'ab-wheel' in p).map(([id]) => id)).toEqual(['home-dumbbells']);
  });
});
