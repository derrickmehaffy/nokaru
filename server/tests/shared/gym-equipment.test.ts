import fs from 'node:fs';
import path from 'node:path';

import {
  EQUIPMENT_DATA,
  EQUIPMENT_FAMILIES,
  EQUIPMENT_LABELS,
  EquipmentProfile,
  PRESETS,
  SLOTS,
  canDo,
  inclineCap,
  selectCardio,
  selectExercise,
  slotOf,
  type EquipmentProfileValue,
} from '../../src/shared';

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'gym');
const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gym-equipment.json'), 'utf8'));
type Vec<I> = { name?: string; input: I; expected: unknown };
const v = fixture.vectors as {
  presetSelection: Vec<{ preset: keyof typeof PRESETS; slot: string }>[];
  busySwap: Vec<{ preset: keyof typeof PRESETS; slot: string; busy: string[] }>[];
  lastUsed: Vec<{ preset: keyof typeof PRESETS; slot: string; lastUsed: string }>[];
  partialEquipment: Vec<{ equipment: EquipmentProfileValue; slot: string }>[];
  cardio: Vec<{ preset: keyof typeof PRESETS; kind: 'warmup' | 'finisher' | 'incline-walk' }>[];
};

describe('the research data (gym-equipment.json v1.1)', () => {
  it('the shared data equals the fixture', () => {
    const { families, implicit, requirements, cardioPreference, labels, presets, slotCandidates } = fixture;
    expect(JSON.parse(JSON.stringify(EQUIPMENT_DATA))).toEqual({ families, implicit, requirements, cardioPreference, labels, presets, slotCandidates });
  });

  it('the labels are exported typed: the walk-or-march fallback', () => {
    expect(EQUIPMENT_LABELS['brisk-walk-or-march']).toEqual({ copyKey: 'cardio.fallback', text: 'Brisk walk, marching or seated marching' });
    expect(fixture.version).toBe('1.1');
  });

  it('has 14 families, 5 presets and the 6 lift slots of the program', () => {
    expect(EQUIPMENT_FAMILIES).toHaveLength(14);
    expect(Object.keys(PRESETS)).toEqual(['big-box', 'hotel', 'home-dumbbells', 'bodyweight', 'bodyweight-bands']);
    expect(SLOTS).toEqual(['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press']);
  });

  it('every slot candidate is an exercise or swap of that slot in the library', () => {
    for (const slot of SLOTS) for (const id of EQUIPMENT_DATA.slotCandidates[slot]) expect(slotOf(id)).toBe(slot);
  });

  it('there are 59 vectors', () => {
    expect(Object.values(v).reduce((n, list) => n + list.length, 0)).toBe(59);
  });
});

describe('selectExercise', () => {
  it.each(v.presetSelection.map((c) => [`${c.input.preset} ${c.input.slot}`, c] as const))('preset: %s', (_n, c) => {
    expect(selectExercise({ equipment: PRESETS[c.input.preset], slot: c.input.slot })).toEqual(c.expected);
  });

  it.each(v.busySwap.map((c) => [`${c.input.slot} busy ${c.input.busy.join('+')}`, c] as const))('busy: %s', (_n, c) => {
    expect(selectExercise({ equipment: PRESETS[c.input.preset], slot: c.input.slot, busy: c.input.busy })).toEqual(c.expected);
  });

  it.each(v.lastUsed.map((c) => [`${c.input.preset} ${c.input.slot} last ${c.input.lastUsed}`, c] as const))('last used: %s', (_n, c) => {
    expect(selectExercise({ equipment: PRESETS[c.input.preset], slot: c.input.slot, lastUsed: c.input.lastUsed })).toEqual(c.expected);
  });

  it.each(v.partialEquipment.map((c) => [c.name!, c] as const))('partial equipment: %s', (_n, c) => {
    expect(selectExercise({ equipment: c.input.equipment, slot: c.input.slot })).toEqual(c.expected);
  });

  it('last time was the main exercise: it stays, reported as main', () => {
    expect(selectExercise({ equipment: PRESETS['big-box'], slot: 'leg-press', lastUsed: 'leg-press' })).toEqual({ exercise: 'leg-press', status: 'main' });
  });

  it('a busy last-used exercise is not kept', () => {
    expect(selectExercise({ equipment: PRESETS['big-box'], slot: 'seated-row', lastUsed: 'cable-row', busy: ['cable-row'] })).toEqual({
      exercise: 'seated-row',
      status: 'main',
    });
  });

  it('a last-used id from another slot is ignored', () => {
    expect(selectExercise({ equipment: PRESETS['big-box'], slot: 'leg-press', lastUsed: 'db-row' })).toEqual({ exercise: 'leg-press', status: 'main' });
  });

  it('an unknown slot throws', () => {
    expect(() => selectExercise({ equipment: {}, slot: 'deadlift' })).toThrow(RangeError);
  });

  it('canDo: attributes matter (an adjustable bench, the seated curl)', () => {
    expect(canDo({ dumbbells: {}, bench: { adjustable: false } }, 'db-shoulder-press')).toBe(false);
    expect(canDo({ dumbbells: {}, bench: { adjustable: true } }, 'db-shoulder-press')).toBe(true);
    expect(canDo({ 'leg-curl': { variants: ['lying'] } }, 'seated-leg-curl')).toBe(false);
    expect(canDo({}, 'glute-bridge')).toBe(true);
  });
});

describe('selectCardio and inclineCap', () => {
  it.each(v.cardio.map((c) => [`${c.input.preset} ${c.input.kind}`, c] as const))('%s', (_n, c) => {
    expect(selectCardio({ equipment: PRESETS[c.input.preset], kind: c.input.kind })).toEqual(c.expected);
  });

  it('the incline cap is min(8, the treadmill max), and a treadmill without a stated max allows 8', () => {
    expect(inclineCap({ treadmill: { maxInclinePct: 5 } })).toBe(5);
    expect(inclineCap({ treadmill: { maxInclinePct: 15 } })).toBe(8);
    expect(inclineCap({ treadmill: {} })).toBe(8);
    expect(inclineCap({})).toBeNull();
  });

  it('an elliptical is the warm-up when there is no bike', () => {
    expect(selectCardio({ equipment: { elliptical: {}, treadmill: {} }, kind: 'warmup' })).toEqual({ equipment: 'elliptical' });
  });
});

describe('EquipmentProfile (what a gym stores)', () => {
  it('every preset parses', () => {
    for (const preset of Object.values(PRESETS)) expect(EquipmentProfile.safeParse(preset).success).toBe(true);
  });

  it.each<[string, unknown]>([
    ['an unknown family', { rowing: {} }],
    ['an attribute on a family that has none', { 'leg-press': { maxLb: 10 } }],
    ['leg-curl with no variant', { 'leg-curl': { variants: [] } }],
    ['leg-curl with an unknown variant', { 'leg-curl': { variants: ['standing'] } }],
    ['leg-curl with a repeated variant', { 'leg-curl': { variants: ['lying', 'lying'] } }],
    ['dumbbells over 200 lb', { dumbbells: { maxLb: 250 } }],
    ['dumbbells under 5 lb', { dumbbells: { maxLb: 2 } }],
    ['bench adjustable not boolean', { bench: { adjustable: 'yes' } }],
    ['treadmill incline over 30%', { treadmill: { maxInclinePct: 31 } }],
    ['a family that is not an object', { bike: true }],
    ['not an object', ['bike']],
  ])('refuses %s', (_label, value) => {
    expect(EquipmentProfile.safeParse(value).success).toBe(false);
  });

  it('optional attributes may be left out', () => {
    expect(EquipmentProfile.safeParse({ dumbbells: {}, bench: {}, treadmill: {} }).success).toBe(true);
  });
});

describe('fixtures match the research library', () => {
  const dir = [process.env.NOKARU_RESEARCH_DIR, path.join(__dirname, '..', '..', '..', 'docs', 'research', 'library')]
    .filter((d): d is string => !!d)
    .find((d) => fs.existsSync(path.join(d, 'gym-equipment.json')));
  (dir ? it : it.skip)('gym-equipment.json is unchanged', () => {
    expect(fs.readFileSync(path.join(FIXTURES, 'gym-equipment.json'), 'utf8')).toBe(fs.readFileSync(path.join(dir!, 'gym-equipment.json'), 'utf8'));
  });
});
