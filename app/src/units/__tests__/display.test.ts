/**
 * The units display layer: with Show both off, every value reads exactly as the screens' helpers
 * read it today (so moving a screen onto it changes nothing); with it on, the other system follows
 * in brackets, and the spoken form joins the two with a comma. A gym weight keeps its entered unit
 * first, whatever the user's system.
 */
import * as fc from 'fast-check';
import Storage from 'expo-sqlite/kv-store';
import { formatWeight as sharedWeight } from '@nokaru/shared';

import { distanceText } from '@/features/activity/gps/distance';
import { formatWeight as liftNumber } from '@/features/gym/plan';
import { heightText } from '@/features/profile/logic';
import { shown } from '@/features/progress/body/units';
import { formatAmount, unitFor } from '@/features/water/units';
import { useProfile } from '@/state/profile';
import { bodyLength, bodyWeight, distance, height, liftWeight, water } from '../display';
import { resetShowBothCache, setShowBoth, SHOW_BOTH_KEY, unitPrefsNow } from '../prefs';

const IMP = { system: 'imperial' as const, showBoth: false };
const MET = { system: 'metric' as const, showBoth: false };
const both = (p: typeof IMP | typeof MET) => ({ ...p, showBoth: true });

describe('Show both off: today’s text exactly', () => {
  it('for every value and system', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 400, noNaN: true }), fc.constantFrom(IMP, MET), (v, p) => {
        expect(bodyWeight(v, p).text).toBe(sharedWeight(v, p.system));
        expect(height(v + 50, p).text).toBe(heightText(v + 50, p.system));
        expect(distance(v * 100, p).text).toBe(distanceText(v * 100, p.system));
        expect(water(v * 10, p).text).toBe(formatAmount(v * 10, unitFor(p.system)));
        expect(bodyLength(v, p).text).toBe(`${shown(v, p.system)} ${p.system === 'imperial' ? 'in' : 'cm'}`);
        expect(liftWeight(v, 'lb', p).text).toBe(`${liftNumber(v)} lb`);
      }),
    );
  });
});

describe('Show both on: the other system in brackets', () => {
  it('body weight, height, distance, water and body measurements', () => {
    expect(bodyWeight(83.915, both(IMP)).text).toBe('185.0 lb (83.9 kg)');
    expect(bodyWeight(83.915, both(MET)).text).toBe('83.9 kg (185.0 lb)');
    expect(height(160, both(IMP)).text).toBe('5′ 3″ (160 cm)');
    expect(distance(2960, both(MET)).text).toBe('2.96 km (1.84 mi)');
    expect(water(500, both(MET)).text).toBe('500 ml (16.9 oz)');
    expect(bodyLength(82.55, both(IMP)).text).toBe('32.5 in (82.6 cm)');
  });

  it('a gym weight keeps its entered unit first, whatever the system', () => {
    expect(liftWeight(90, 'lb', { showBoth: true }).text).toBe('90 lb (40.8 kg)');
    expect(liftWeight(20, 'kg', { showBoth: true }).text).toBe('20 kg (44.1 lb)');
    expect(liftWeight(90, 'lb', { showBoth: false }).text).toBe('90 lb');
  });

  it('spoken: units in words, the two joined with a comma, no brackets', () => {
    expect(bodyWeight(83.915, both(IMP)).spoken).toBe('185.0 pounds, 83.9 kilograms');
    expect(height(160, both(IMP)).spoken).toBe('5 feet 3 inches, 160 centimetres');
    expect(distance(1609.344, IMP).spoken).toBe('1.00 miles');
    expect(liftWeight(90, 'lb', { showBoth: true }).spoken).not.toMatch(/[()]/);
  });
});

describe('preferences', () => {
  afterEach(() => {
    Storage.removeItemSync(SHOW_BOTH_KEY);
    resetShowBothCache();
    useProfile.setState({ profile: null });
  });

  it('the system follows the profile (imperial unless set); Show both is off until turned on, and kept', () => {
    expect(unitPrefsNow()).toEqual({ system: 'imperial', showBoth: false });
    useProfile.setState({ profile: { units: 'metric' } as never });
    setShowBoth(true);
    expect(unitPrefsNow()).toEqual({ system: 'metric', showBoth: true });
    resetShowBothCache();
    expect(unitPrefsNow().showBoth).toBe(true);
  });
});
