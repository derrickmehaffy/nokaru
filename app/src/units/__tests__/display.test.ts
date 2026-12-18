/**
 * The units display layer: the shared module's words (preferences.md §3) with the user's system and
 * Show both, the phone's pace and speed guard, and the preferences read from the profile and the
 * synced Show both. Synthetic figures only.
 */
import * as fc from 'fast-check';
import Storage from 'expo-sqlite/kv-store';
import { formatMeasure, measureSpoken, type MeasureKind } from '@nokaru/shared';

import { resetShowBothCache, SHOW_BOTH_KEY } from '@/features/preferences/prefs';
import { useProfile } from '@/state/profile';
import { show, unitPrefsNow } from '../display';

const KINDS: MeasureKind[] = ['bodyWeight', 'height', 'water', 'distance', 'bodyLength', 'calories', 'protein', 'liftFigure', 'volume'];

describe('show', () => {
  it('is the shared module’s text and words, for every kind, system and Show both', () => {
    fc.assert(
      fc.property(fc.constantFrom(...KINDS), fc.double({ min: 0, max: 5000, noNaN: true }), fc.constantFrom('imperial' as const, 'metric' as const), fc.boolean(), (kind, v, units, showBoth) => {
        const o = { units, showBoth };
        expect(show(kind, v, o)).toEqual({ text: formatMeasure(kind, v, o), spoken: measureSpoken(kind, v, o) });
      }),
    );
  });

  it('passes the row’s unit and the open card’s order through', () => {
    const prefs = { units: 'metric' as const, showBoth: false };
    expect(show('lift', 45, prefs, { storedUnit: 'lb' })?.text).toBe('20.4 kg (45 lb)');
    expect(show('lift', 45, prefs, { storedUnit: 'lb', storedFirst: true })?.text).toBe('45 lb (20.4 kg)');
    expect(show('bodyWeight', 83.915, { units: 'imperial', showBoth: true })?.text).toBe('185.0 lb (83.9 kg)');
  });

  it('shows nothing for a non-number, or a pace or speed that isn’t above 0', () => {
    const prefs = { units: 'imperial' as const, showBoth: false };
    for (const v of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) expect(show('bodyWeight', v, prefs)).toBeNull();
    for (const kind of ['pace', 'speed'] as const) {
      expect(show(kind, 0, prefs)).toBeNull();
      expect(show(kind, -1, prefs)).toBeNull();
    }
    expect(show('pace', 330, prefs)?.text).toMatch(/ \/mi$/);
    // Zero is a real figure elsewhere
    expect(show('water', 0, prefs)?.text).toBe('0 fl oz');
  });
});

describe('preferences', () => {
  afterEach(() => {
    Storage.removeItemSync(SHOW_BOTH_KEY);
    resetShowBothCache();
    useProfile.setState({ profile: null });
  });

  it('the system follows the profile (imperial with none); Show both is the synced preference', () => {
    expect(unitPrefsNow()).toEqual({ units: 'imperial', showBoth: false });
    useProfile.setState({ profile: { units: 'metric' } as never });
    Storage.setItemSync(SHOW_BOTH_KEY, '1');
    resetShowBothCache();
    expect(unitPrefsNow()).toEqual({ units: 'metric', showBoth: true });
  });
});
