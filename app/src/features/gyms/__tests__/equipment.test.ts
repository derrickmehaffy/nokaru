/**
 * The equipment profile model (task E1; brief §2.1, §2.2, §6.5, decision D10): the
 * checklist groups, presets, ticks, attributes, "Not sure", units and unknown families.
 * Every profile it produces must pass the shared EquipmentProfile schema.
 */
import * as fc from 'fast-check';
import { EQUIPMENT_FAMILIES, EquipmentProfile, PRESET_IDS, PRESETS, type EquipmentFamily, type PresetId } from '@nokaru/shared';

import {
  applyPreset,
  dumbbellsForDisplay,
  dumbbellsFromDisplay,
  EQUIP_GROUPS,
  FAMILY_LABELS,
  familiesNeededBy,
  matchingPreset,
  NOT_SURE_FALLBACK,
  removeFamily,
  setAttr,
  toggleFamily,
  unknownFamilies,
  type AttrFamily,
} from '../equipment';
import type { EquipmentProfileValue } from '../schema';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('equipment model', () => {
  it('the checklist groups are 14 machines, 12 free weights and stations and 3 cardio, covering all 29 EQUIPMENT_FAMILIES once', () => {
    expect(EQUIP_GROUPS.machines).toHaveLength(14);
    expect(EQUIP_GROUPS.free).toHaveLength(12);
    expect(EQUIP_GROUPS.cardio).toHaveLength(3);
    const all = [...EQUIP_GROUPS.machines, ...EQUIP_GROUPS.free, ...EQUIP_GROUPS.cardio];
    expect(new Set(all).size).toBe(29);
    expect([...all].sort()).toEqual([...EQUIPMENT_FAMILIES].sort());
    // The plan's families keep their places at the top of each group; the lift library's follow
    expect(EQUIP_GROUPS.machines.slice(0, 7)).toEqual(['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'leg-curl', 'shoulder-press', 'assisted-pullup']);
    expect(EQUIP_GROUPS.free.slice(0, 4)).toEqual(['cable', 'dumbbells', 'bench', 'bands']);
    expect(EQUIP_GROUPS.cardio).toEqual(['bike', 'elliptical', 'treadmill']);
    for (const f of all) expect(FAMILY_LABELS[f].length).toBeGreaterThan(0);
    expect(FAMILY_LABELS['leg-curl']).toBe('Leg curl machine');
    expect(FAMILY_LABELS.cable).toBe('Cable station');
    // Every family has its own name, never "Other equipment"
    for (const f of all) expect(FAMILY_LABELS[f]).not.toBe('Other equipment');
    expect(FAMILY_LABELS.rack).toBe('Squat or power rack');
    expect(FAMILY_LABELS['calf-raise']).toBe('Calf raise machine');
  });

  it('the lift library families\' attributes: rack safeties, the heaviest kettlebell, calf raise standing / seated / both', () => {
    let eq = setAttr({}, 'rack', true, null);
    expect(eq.rack).toEqual({ safeties: true });
    eq = setAttr(eq, 'rack', false, null);
    expect(eq.rack).toEqual({ safeties: false });
    expect(setAttr({}, 'kettlebells', 37, null).kettlebells).toEqual({ maxLb: 35 });
    expect(setAttr({}, 'kettlebells', 900, null).kettlebells).toEqual({ maxLb: 200 });
    expect(setAttr({}, 'calf-raise', 'seated', null)['calf-raise']).toEqual({ variants: ['seated'] });
    expect(setAttr({}, 'calf-raise', 'both', null)['calf-raise']).toEqual({ variants: ['standing', 'seated'] });
    // "Not sure" about safeties leaves them unset (QA 2 on 1.9.1), from Yes or No alike; the gates
    // read only safeties: true, so the back squat and bench press still ask the rack question
    expect(setAttr({}, 'rack', 'notSure', null).rack).toEqual({});
    expect(setAttr({ rack: { safeties: true } }, 'rack', 'notSure', null).rack).toEqual({});
    expect(setAttr({ rack: { safeties: false } }, 'rack', 'notSure', 'hotel').rack).toEqual({});
    expect(toggleFamily({}, 'rack', true, null).rack).toEqual({});
    expect(toggleFamily({}, 'kettlebells', true, null).kettlebells).toEqual({ maxLb: 35 });
    expect(toggleFamily({}, 'barbell', true, null).barbell).toEqual({});
  });

  it('applyPreset replaces the equipment with PRESETS[id] and sets preset', () => {
    for (const id of PRESET_IDS) {
      const r = applyPreset(id);
      expect(r).toEqual({ preset: id, equipment: PRESETS[id] });
      // A copy: editing it never touches the shared constant.
      expect(r.equipment).not.toBe(PRESETS[id]);
    }
  });

  it("ticking a family takes the preset's attribute, else the D10 fallback", () => {
    // From hotel (treadmill 12, dumbbells 50, flat bench), tick the things it lacks.
    expect(toggleFamily({}, 'treadmill', true, 'big-box')).toEqual({ treadmill: { maxInclinePct: 15 } });
    expect(toggleFamily({}, 'bench', true, 'big-box')).toEqual({ bench: { adjustable: true } });
    expect(toggleFamily({}, 'leg-curl', true, 'hotel')).toEqual({ 'leg-curl': { variants: ['seated', 'lying'] } });
    expect(toggleFamily({}, 'dumbbells', true, 'bodyweight')).toEqual({ dumbbells: { maxLb: 50 } });
    expect(toggleFamily({}, 'bench', true, null)).toEqual({ bench: { adjustable: false } });
    expect(toggleFamily({}, 'treadmill', true, null)).toEqual({ treadmill: { maxInclinePct: 12 } });
    expect(toggleFamily({}, 'leg-press', true, null)).toEqual({ 'leg-press': {} });
    // Unticking removes it; ticking an already ticked family keeps its values.
    expect(toggleFamily({ bike: {}, dumbbells: { maxLb: 80 } }, 'bike', false, null)).toEqual({ dumbbells: { maxLb: 80 } });
    expect(toggleFamily({ dumbbells: { maxLb: 80 } }, 'dumbbells', true, 'hotel')).toEqual({ dumbbells: { maxLb: 80 } });
  });

  it("Not sure keeps the preset's value; with none: leg curl both, dumbbells 50 lb, bench not adjustable, treadmill 12", () => {
    expect(NOT_SURE_FALLBACK).toEqual({
      'leg-curl': { variants: ['seated', 'lying'] },
      dumbbells: { maxLb: 50 },
      bench: { adjustable: false },
      treadmill: { maxInclinePct: 12 },
      rack: {},
      kettlebells: { maxLb: 35 },
      'calf-raise': { variants: ['standing', 'seated'] },
    });
    const custom: EquipmentProfileValue = {
      'leg-curl': { variants: ['seated'] },
      dumbbells: { maxLb: 25 },
      bench: { adjustable: false },
      treadmill: { maxInclinePct: 3 },
    };
    // From big-box: its values.
    expect(setAttr(custom, 'leg-curl', 'notSure', 'big-box')['leg-curl']).toEqual({ variants: ['seated', 'lying'] });
    expect(setAttr(custom, 'dumbbells', 'notSure', 'big-box').dumbbells).toEqual({ maxLb: 100 });
    expect(setAttr(custom, 'bench', 'notSure', 'big-box').bench).toEqual({ adjustable: true });
    expect(setAttr(custom, 'treadmill', 'notSure', 'big-box').treadmill).toEqual({ maxInclinePct: 15 });
    // From a preset without the family, or no preset: the D10 fallbacks.
    for (const from of ['bodyweight', null] as const) {
      expect(setAttr(custom, 'leg-curl', 'notSure', from)['leg-curl']).toEqual({ variants: ['seated', 'lying'] });
      expect(setAttr(custom, 'dumbbells', 'notSure', from).dumbbells).toEqual({ maxLb: 50 });
      expect(setAttr(custom, 'bench', 'notSure', from).bench).toEqual({ adjustable: false });
      expect(setAttr(custom, 'treadmill', 'notSure', from).treadmill).toEqual({ maxInclinePct: 12 });
    }
    // Other families are untouched.
    expect(setAttr({ ...custom, bike: {} }, 'bench', 'notSure', null).bike).toEqual({});
  });

  it('setAttr sets each attribute', () => {
    expect(setAttr({}, 'leg-curl', 'seated', null)['leg-curl']).toEqual({ variants: ['seated'] });
    expect(setAttr({}, 'leg-curl', 'lying', null)['leg-curl']).toEqual({ variants: ['lying'] });
    expect(setAttr({}, 'leg-curl', 'both', null)['leg-curl']).toEqual({ variants: ['seated', 'lying'] });
    expect(setAttr({}, 'dumbbells', 63, null).dumbbells).toEqual({ maxLb: 65 });
    expect(setAttr({}, 'dumbbells', 900, null).dumbbells).toEqual({ maxLb: 200 });
    expect(setAttr({}, 'bench', true, null).bench).toEqual({ adjustable: true });
    expect(setAttr({}, 'treadmill', 40, null).treadmill).toEqual({ maxInclinePct: 30 });
    expect(setAttr({}, 'treadmill', -2, null).treadmill).toEqual({ maxInclinePct: 0 });
  });

  it('unticking everything gives {} and is valid', () => {
    let eq: EquipmentProfileValue = applyPreset('big-box').equipment;
    for (const f of EQUIPMENT_FAMILIES) eq = toggleFamily(eq, f, false, 'big-box');
    expect(eq).toEqual({});
    expect(EquipmentProfile.safeParse(eq).success).toBe(true);
  });

  it('matchingPreset returns the preset when the ticks match exactly, else null', () => {
    for (const id of PRESET_IDS) expect(matchingPreset(copy(PRESETS[id]))).toBe(id);
    expect(matchingPreset({})).toBe('bodyweight');
    expect(matchingPreset({ bands: {} })).toBe('bodyweight-bands');
    expect(matchingPreset({ bands: {}, bike: {} })).toBeNull();
    // Same ticks, different attribute: not the preset.
    expect(matchingPreset({ ...copy(PRESETS.hotel), dumbbells: { maxLb: 60 } })).toBeNull();
    // Key order doesn't matter.
    const { treadmill, ...rest } = copy(PRESETS.hotel);
    expect(matchingPreset({ treadmill, ...rest })).toBe('hotel');
    // An unknown family is never a preset.
    expect(matchingPreset({ ...copy(PRESETS.bodyweight), rower: {} } as EquipmentProfileValue)).toBeNull();
  });

  it('dumbbells max in kg shows rounded to 2 kg and stores lb rounded to 5, clamped 5–200', () => {
    expect(dumbbellsForDisplay(50, 'imperial')).toEqual({ value: 50, unit: 'lb' });
    expect(dumbbellsForDisplay(50, 'metric')).toEqual({ value: 22, unit: 'kg' }); // 22.7 kg
    expect(dumbbellsForDisplay(100, 'metric')).toEqual({ value: 46, unit: 'kg' }); // 45.4 kg
    expect(dumbbellsForDisplay(5, 'metric')).toEqual({ value: 2, unit: 'kg' });
    expect(dumbbellsFromDisplay(22, 'metric')).toBe(50); // 48.5 lb
    expect(dumbbellsFromDisplay(46, 'metric')).toBe(100); // 101.4 lb
    expect(dumbbellsFromDisplay(1, 'metric')).toBe(5);
    expect(dumbbellsFromDisplay(150, 'metric')).toBe(200);
    expect(dumbbellsFromDisplay(52, 'imperial')).toBe(50);
    expect(dumbbellsFromDisplay(53, 'imperial')).toBe(55);
    expect(dumbbellsFromDisplay(0, 'imperial')).toBe(5);
    expect(dumbbellsFromDisplay(205, 'imperial')).toBe(200);
    // Every 5 lb step shows a different kg value, so the stepper never looks stuck.
    const shown = Array.from({ length: 40 }, (_, i) => dumbbellsForDisplay(5 + 5 * i, 'metric').value);
    for (let i = 1; i < shown.length; i += 1) expect(shown[i]).toBeGreaterThan(shown[i - 1]);
  });

  it('unknown families are kept through every edit', () => {
    const start = { ...copy(PRESETS.hotel), rower: { seats: 2 } } as unknown as EquipmentProfileValue;
    expect(unknownFamilies(start)).toEqual(['rower']);
    expect(unknownFamilies(PRESETS['big-box'])).toEqual([]);
    const edits: ((e: EquipmentProfileValue) => EquipmentProfileValue)[] = [
      (e) => toggleFamily(e, 'bike', false, 'hotel'),
      (e) => toggleFamily(e, 'leg-press', true, 'hotel'),
      (e) => setAttr(e, 'dumbbells', 70, 'hotel'),
      (e) => setAttr(e, 'bench', 'notSure', 'hotel'),
      (e) => removeFamily(e, 'treadmill'),
    ];
    let eq = start;
    for (const edit of edits) {
      eq = edit(eq);
      expect((eq as Record<string, unknown>).rower).toEqual({ seats: 2 });
    }
    // Only removeFamily on that very key removes it.
    expect(removeFamily(eq, 'rower' as EquipmentFamily)).not.toHaveProperty('rower');
  });

  it('familiesNeededBy(db-bench) is dumbbells and bench', () => {
    expect(familiesNeededBy('db-bench')).toEqual(['dumbbells', 'bench']);
    expect(familiesNeededBy('leg-press')).toEqual(['leg-press']);
    expect(familiesNeededBy('glute-bridge')).toEqual([]);
    expect(familiesNeededBy('no-such-exercise')).toEqual([]);
  });

  it('every profile the editor can produce passes EquipmentProfile from @nokaru/shared (fast-check over edit sequences)', () => {
    const family = fc.constantFrom(...EQUIPMENT_FAMILIES);
    const preset = fc.option(fc.constantFrom(...PRESET_IDS), { nil: null });
    const attrValue: Record<AttrFamily, fc.Arbitrary<unknown>> = {
      'leg-curl': fc.constantFrom('seated', 'lying', 'both', 'notSure'),
      dumbbells: fc.oneof(fc.integer({ min: -50, max: 400 }), fc.constant('notSure')),
      bench: fc.oneof(fc.boolean(), fc.constant('notSure')),
      treadmill: fc.oneof(fc.integer({ min: -5, max: 60 }), fc.constant('notSure')),
      rack: fc.oneof(fc.boolean(), fc.constant('notSure')),
      kettlebells: fc.oneof(fc.integer({ min: -50, max: 400 }), fc.constant('notSure')),
      'calf-raise': fc.constantFrom('standing', 'seated', 'both', 'notSure'),
    };
    const edit = fc.oneof(
      fc.record({ kind: fc.constant('preset' as const), id: fc.constantFrom(...PRESET_IDS) }),
      fc.record({ kind: fc.constant('toggle' as const), f: family, on: fc.boolean(), from: preset }),
      fc.record({ kind: fc.constant('remove' as const), f: family }),
      fc
        .constantFrom(...(Object.keys(attrValue) as AttrFamily[]))
        .chain((f) => fc.record({ kind: fc.constant('attr' as const), f: fc.constant(f), v: attrValue[f], from: preset })),
    );
    fc.assert(
      fc.property(fc.constantFrom<PresetId>(...PRESET_IDS), fc.array(edit, { maxLength: 30 }), (start, edits) => {
        let eq = applyPreset(start).equipment;
        for (const e of edits) {
          if (e.kind === 'preset') eq = applyPreset(e.id).equipment;
          else if (e.kind === 'toggle') eq = toggleFamily(eq, e.f, e.on, e.from);
          else if (e.kind === 'remove') eq = removeFamily(eq, e.f);
          else eq = setAttr(eq, e.f, e.v, e.from);
          expect(EquipmentProfile.safeParse(eq).success).toBe(true);
        }
        // The shared constants are never mutated.
        expect(PRESETS.hotel).toEqual({ dumbbells: { maxLb: 50 }, bench: { adjustable: false }, bike: {}, treadmill: { maxInclinePct: 12 } });
      }),
      { numRuns: 300 },
    );
  });
});
