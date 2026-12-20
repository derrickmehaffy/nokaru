/**
 * preferences.md §3 and §8: the shared measure module. Each kind in both systems, with and without
 * Show both, at the rounding edges; lifts in each order; derived lift figures from mixed units;
 * spoken words; and measureParts, toSystem and unitLabel agreeing with formatMeasure.
 */
import { formatMeasure, measureParts, measureSpoken, toSystem, unitLabel, type MeasureKind, type MeasureOpts } from '../../src/shared/units';

const LB = 0.45359237;
type Vector = [MeasureKind, number, MeasureOpts, string];

const VECTORS: Vector[] = [
  // Body weight: 1 decimal both ways
  ['bodyWeight', 150 * LB, { units: 'imperial' }, '150.0 lb'],
  ['bodyWeight', 150 * LB, { units: 'metric' }, '68.0 kg'],
  ['bodyWeight', 150 * LB, { units: 'imperial', showBoth: true }, '150.0 lb (68.0 kg)'],
  ['bodyWeight', 0.05, { units: 'metric' }, '0.1 kg'],
  // Height: total inches first, then split
  ['height', 66 * 2.54, { units: 'imperial' }, '5 ft 6 in'],
  ['height', 66 * 2.54, { units: 'metric' }, '168 cm'],
  ['height', 66 * 2.54, { units: 'imperial', showBoth: true }, '5 ft 6 in (168 cm)'],
  ['height', 182.8, { units: 'imperial' }, '6 ft 0 in'],
  ['height', 66.5 * 2.54, { units: 'imperial' }, '5 ft 7 in'],
  // Water: US fl oz, whole; ml under 1 L, then L to 1 decimal
  ['water', 1892.7, { units: 'imperial' }, '64 fl oz'],
  ['water', 1892.7, { units: 'metric' }, '1.9 L'],
  ['water', 1892.7, { units: 'imperial', showBoth: true }, '64 fl oz (1.9 L)'],
  ['water', 999, { units: 'metric' }, '999 ml'],
  ['water', 1000, { units: 'metric' }, '1.0 L'],
  // Distance: 2 decimals
  ['distance', 4989, { units: 'imperial' }, '3.10 mi'],
  ['distance', 4989, { units: 'imperial', showBoth: true }, '3.10 mi (4.99 km)'],
  ['distance', 4989, { units: 'metric' }, '4.99 km'],
  // Food: as logged; Show both adds the other to 1 decimal
  ['food', 100, { units: 'imperial', storedUnit: 'g' }, '100 g'],
  ['food', 100, { units: 'imperial', storedUnit: 'g', showBoth: true }, '100 g (3.5 oz)'],
  ['food', 250, { units: 'metric', storedUnit: 'ml', showBoth: true }, '250 ml (8.5 fl oz)'],
  ['food', 8, { units: 'imperial', storedUnit: 'fl_oz', showBoth: true }, '8 fl oz (236.6 ml)'],
  // Calories and protein: unchanged, whatever Show both says
  ['calories', 500, { units: 'imperial', showBoth: true }, '500 kcal'],
  ['protein', 20.5, { units: 'metric', showBoth: true }, '20.5 g'],
  // Lifts, read-only: the system first, the stored figure whenever it differs
  ['lift', 45, { units: 'metric', storedUnit: 'lb' }, '20.4 kg (45 lb)'],
  ['lift', 45, { units: 'metric', storedUnit: 'lb', showBoth: true }, '20.4 kg (45 lb)'],
  ['lift', 45, { units: 'imperial', storedUnit: 'lb' }, '45 lb'],
  ['lift', 45, { units: 'imperial', storedUnit: 'lb', showBoth: true }, '45 lb (20.4 kg)'],
  ['lift', 20, { units: 'imperial', storedUnit: 'kg' }, '44.1 lb (20 kg)'],
  // Lifts on the open card: the stored figure first
  ['lift', 45, { units: 'metric', storedUnit: 'lb', storedFirst: true }, '45 lb (20.4 kg)'],
  ['lift', 45, { units: 'imperial', storedUnit: 'lb', storedFirst: true }, '45 lb'],
  ['lift', 45, { units: 'imperial', storedUnit: 'lb', storedFirst: true, showBoth: true }, '45 lb (20.4 kg)'],
  // Plates and equipment: the gym's unit first, the other only with Show both
  ['plates', 20, { units: 'imperial', storedUnit: 'kg' }, '20 kg'],
  ['plates', 20, { units: 'imperial', storedUnit: 'kg', showBoth: true }, '20 kg (44.1 lb)'],
  ['equipment', 45, { units: 'metric', storedUnit: 'lb', showBoth: true }, '45 lb (20.4 kg)'],
  // Body measurements: 1 decimal both ways
  ['bodyLength', 81.28, { units: 'imperial' }, '32.0 in'],
  ['bodyLength', 81.28, { units: 'imperial', showBoth: true }, '32.0 in (81.3 cm)'],
  // Pace and speed: the system only, Show both adds nothing
  ['pace', 345, { units: 'metric', showBoth: true }, '5:45 /km'],
  ['pace', 345, { units: 'imperial', showBoth: true }, '9:15 /mi'],
  ['speed', 22.85, { units: 'imperial', showBoth: true }, '14.2 mph'],
  ['speed', 22.85, { units: 'metric' }, '22.9 km/h'],
  // Volume: whole, with thousands
  ['volume', 12450, { units: 'imperial', storedUnit: 'lb', showBoth: true }, '12,450 lb (5,647 kg)'],
  // QA 3 on #896: the ml/L edge after rounding, and the half-up epsilon
  ['water', 999.6, { units: 'metric' }, '1.0 L'],
  ['distance', 1005, { units: 'metric' }, '1.01 km'],
  // The plates' other figure, whole when whole (QA 3)
  ['plates', 10, { units: 'metric', storedUnit: 'kg', showBoth: true }, '10 kg (22 lb)'],
  // Thousands commas, as volume writes them (Site on #896)
  ['food', 2260, { units: 'metric', storedUnit: 'g', showBoth: true }, '2,260 g (79.7 oz)'],
  ['food', 1250.5, { units: 'metric', storedUnit: 'ml' }, '1,250.5 ml'],
  ['calories', 2003, { units: 'metric' }, '2,003 kcal'],
  ['water', 59147, { units: 'imperial' }, '2,000 fl oz'],
  ['food', 999, { units: 'metric', storedUnit: 'g' }, '999 g'],
  // The Show-both figure groups too (QA 3's P10 on #905)
  ['food', 40, { units: 'imperial', storedUnit: 'oz', showBoth: true }, '40 oz (1,134.0 g)'],
  ['volume', -12450, { units: 'imperial', storedUnit: 'lb' }, '-12,450 lb'],
  // No pace or speed to show (App 1 on #896): stopped or a GPS gap
  ['pace', 0, { units: 'metric' }, '—'],
  ['pace', Infinity, { units: 'imperial' }, '—'],
  ['pace', NaN, { units: 'metric' }, '—'],
  ['speed', 0, { units: 'metric' }, '0.0 km/h'],
  ['speed', -1, { units: 'imperial' }, '—'],
  ['speed', NaN, { units: 'imperial' }, '—'],
];

describe('formatMeasure (§3)', () => {
  it.each(VECTORS)('%s %d %j → %s', (kind, value, opts, want) => {
    expect(formatMeasure(kind, value, opts)).toBe(want);
  });

  it('measureParts is formatMeasure’s parts: main, then other in brackets when there is one', () => {
    for (const [kind, value, opts] of VECTORS) {
      const { main, other } = measureParts(kind, value, opts);
      expect(formatMeasure(kind, value, opts)).toBe(other === null ? main : `${main} (${other})`);
    }
  });

  it('toSystem is the number main shows, and unitLabel the unit it writes (the simple kinds)', () => {
    for (const [kind, value, opts] of VECTORS) {
      if (['height', 'water', 'pace', 'food', 'calories'].includes(kind) || opts.storedFirst || ['plates', 'equipment'].includes(kind)) continue;
      const main = measureParts(kind, value, opts).main;
      if (main === '—') continue;
      expect([kind, Number(main.split(' ')[0].replace(/,/g, ''))]).toEqual([kind, toSystem(kind, value, opts.units, opts.storedUnit)]);
      expect([kind, main.endsWith(` ${unitLabel(kind, opts.units, opts.storedUnit)}`)]).toEqual([kind, true]);
    }
    expect(toSystem('height', 182.8, 'imperial')).toBe(72);
    expect(unitLabel('water', 'imperial')).toBe('fl oz');
    expect(unitLabel('plates', 'imperial', 'kg')).toBe('kg');
  });
});

describe('derived lift figures from mixed units (§3, Site on #872)', () => {
  it('an e1RM from a lb set and a kg set is computed in the system and has no stored figure', () => {
    // 100 lb × 5 and 50 kg × 5, each converted to kg first; Epley: weight × (1 + reps / 30)
    const best = Math.max(...[100 * LB, 50].map((kg) => kg * (1 + 5 / 30)));
    expect(formatMeasure('liftFigure', best, { units: 'metric', storedUnit: 'kg' })).toBe('58.3 kg');
    expect(formatMeasure('liftFigure', best, { units: 'metric', storedUnit: 'kg', showBoth: true })).toBe('58.3 kg (128.6 lb)');
  });

  it('a volume from a lb set and a kg set, whole numbers', () => {
    const kg = 100 * LB * 10 + 50 * 10;
    expect(formatMeasure('volume', kg, { units: 'imperial', storedUnit: 'kg' })).toBe('2,102 lb');
    expect(formatMeasure('volume', kg, { units: 'imperial', storedUnit: 'kg', showBoth: true })).toBe('2,102 lb (954 kg)');
  });
});

describe('measureSpoken (§3, App 1)', () => {
  it.each([
    ['lift', 45, { units: 'metric', storedUnit: 'lb', storedFirst: true }, '45 pounds, 20.4 kilograms'],
    ['lift', 45, { units: 'metric', storedUnit: 'lb' }, '20.4 kilograms, 45 pounds'],
    ['height', 66 * 2.54, { units: 'imperial' }, '5 feet 6 inches'],
    // Zero inches is never said (QA 3 on #875)
    ['height', 182.8, { units: 'imperial' }, '6 feet'],
    ['water', 1892.7, { units: 'imperial', showBoth: true }, '64 fluid ounces, 1.9 liters'],
    // Singular only when the shown figure is exactly 1 (App 1, QA 3)
    ['distance', 1609.344, { units: 'imperial' }, '1 mile'],
    ['bodyWeight', 1.04, { units: 'metric' }, '1 kilogram'],
    ['bodyWeight', 1.5 * LB, { units: 'imperial' }, '1.5 pounds'],
    ['pace', 345, { units: 'imperial' }, '9 minutes 15 seconds per mile'],
    ['speed', 22.85, { units: 'imperial' }, '14.2 miles per hour'],
    ['volume', 12450, { units: 'imperial', storedUnit: 'lb' }, '12450 pounds'],
    ['calories', 1, { units: 'metric' }, '1 calorie'],
    // Below 1 is plural (QA 3 on #896)
    ['protein', 0.5, { units: 'metric' }, '0.5 grams'],
    ['calories', 2003, { units: 'metric' }, '2003 calories'],
    ['pace', 0, { units: 'metric' }, 'not available'],
  ] as Array<[MeasureKind, number, MeasureOpts, string]>)('%s %d %j → %s', (kind, value, opts, want) => {
    expect(measureSpoken(kind, value, opts)).toBe(want);
  });

  it('never an abbreviation or a bracket', () => {
    for (const [kind, value, opts] of VECTORS) {
      const said = measureSpoken(kind, value, opts);
      expect([kind, said]).not.toEqual([kind, expect.stringMatching(/[()]|\b(lb|kg|fl oz|mi|km|cm|ml|kcal|mph)\b/)]);
    }
  });
});
