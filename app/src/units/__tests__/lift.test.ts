/**
 * Lift weights (preferences.md §3): the stored figure exact and first on the open card; the system
 * first read-only; the other unit when they differ or with Show both; spoken in words. Synthetic.
 */
import type { UnitPrefs } from '../display';
import { liftSpoken, liftText } from '../lift';

const IMP = { units: 'imperial' as const, showBoth: false };
const MET = { units: 'metric' as const, showBoth: false };
const BOTH = { units: 'imperial' as const, showBoth: true };

describe('the open card (stored first)', () => {
  const card = (w: number, u: 'lb' | 'kg', prefs: UnitPrefs = IMP) => liftText(w, u, { storedFirst: true, prefs });
  it('as typed when the units agree and Show both is off', () => {
    expect(card(45, 'lb')).toBe('45 lb');
    expect(card(21.25, 'kg', MET)).toBe('21.25 kg');
  });
  it('the other unit when they differ, or with Show both', () => {
    expect(card(45, 'lb', MET)).toBe('45 lb (20.4 kg)');
    expect(card(45, 'lb', BOTH)).toBe('45 lb (20.4 kg)');
    expect(card(21.25, 'kg', IMP)).toBe('21.25 kg (46.8 lb)');
    expect(liftSpoken(45, 'lb', { storedFirst: true, prefs: MET })).toBe('45 pounds, 20.4 kilograms');
  });
});

describe('read-only (the system first)', () => {
  it('the stored figure whenever it differs from the system', () => {
    expect(liftText(45, 'lb', { prefs: IMP })).toBe('45 lb');
    expect(liftText(45, 'lb', { prefs: MET })).toBe('20.4 kg (45 lb)');
    expect(liftText(21.25, 'kg', { prefs: MET })).toBe('21.25 kg');
    expect(liftText(45, 'lb', { prefs: BOTH })).toBe('45 lb (20.4 kg)');
    expect(liftSpoken(45, 'lb', { prefs: MET })).toBe('20.4 kilograms, 45 pounds');
  });
  it('zero is the stored figure alone, either way', () => {
    expect(liftText(0, 'lb', { prefs: MET })).toBe('0 lb');
    expect(liftText(0, 'kg', { storedFirst: true, prefs: BOTH })).toBe('0 kg');
    expect(liftSpoken(0, 'lb', { prefs: MET })).toBe('0 pounds');
  });
});
