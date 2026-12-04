/**
 * The core and stretch extra's copy against health-copy.md (§2's avoid list, §10's checklist): it
 * says what this is (extra core work, feeling looser, optional), never what it fixes. No numbers but
 * the PM's "5-min" entry and the {min} the row fills in (the doses come from the library, not here).
 */
import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { copy, type CopyKey } from '../copy';

const EXTRA_KEYS = (Object.keys(copy) as CopyKey[]).filter((k) => k.startsWith('extra.'));

/** health-copy §2 "avoid", plus the gym-extras §1 claims this block must never make. */
const AVOID = [
  /back pain/i,
  /posture/i,
  /\bfat\b/i,
  /\bburn/i,
  /recover/i,
  /injur/i,
  /\bfix/i,
  /\bheal/i,
  /\bhealthy\b|\bunhealthy\b/i,
  /\bsafe\b|danger/i,
  /\brisk\b/i,
  /\bscore\b|readiness|strain/i,
  /tone up|metabolism|detox/i,
  /you should|you need to|take it easy/i,
  /you missed|failed|streak/i,
  /\bnormal\b/i,
  /!/,
];

describe('the extra copy', () => {
  it('has its strings (each marked "App copy, new for sign-off" in copy.ts)', () => {
    expect(EXTRA_KEYS.length).toBeGreaterThan(20);
    expect(copy['extra.row']).toBe('Extra: core and stretch · about {min} min');
    expect(copy['extra.row.sub']).toBe("Optional. Doesn't count as a session.");
    expect(copy['extra.move']).toBe('5-min extra: core and stretch');
    expect(copy['extra.end.title']).toBe("That's the extra done");
  });

  it.each(EXTRA_KEYS)('%s: nothing from the avoid list', (key) => {
    for (const re of AVOID) expect(copy[key]).not.toMatch(re);
  });

  it('no digits beyond the PM\'s "5-min" entry (the doses are the library\'s)', () => {
    for (const key of EXTRA_KEYS) {
      const text = copy[key].replace(/^5-min(ute)? /, '');
      expect([key, text.replace(/\{[^}]+\}/g, '')]).toEqual([key, expect.not.stringMatching(/\d/)]);
    }
  });

  it('pain is named only in the library\'s own stop rule, word for word', () => {
    const withPain = EXTRA_KEYS.filter((k) => /pain|hurt/i.test(copy[k]));
    expect(withPain).toEqual(['extra.hurt']);
    expect(EXERCISE_LIBRARY.accessory[0].rules).toContain(`${copy['extra.hurt']}.`);
  });

  it('says what it is: optional, core work, feeling looser', () => {
    expect(copy['extra.about']).toMatch(/optional/i);
    expect(copy['extra.about']).toMatch(/core/i);
    expect(copy['extra.about']).toMatch(/looser/i);
  });
});
