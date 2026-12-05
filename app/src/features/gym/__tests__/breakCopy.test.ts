/**
 * The desk break's copy against health-copy.md (§2's avoid list, §10's checklist) and gym-extras §2:
 * it's about moving and feeling looser; it never names blood sugar, posture, disease, back pain,
 * burning, fat, recovery, injury or a fix, and makes no promise. Numbers only in the row's 2–5 min
 * and the push-up's 1–2 sets (the walk's minutes are a placeholder).
 */
import { copy, type CopyKey } from '../copy';

const BREAK_KEYS = (Object.keys(copy) as CopyKey[]).filter((k) => k.startsWith('break.'));

/** health-copy §2 "avoid", plus the gym-extras §2 claims the break must never make. */
const AVOID = [
  /blood|sugar|glucose|insulin/i,
  /posture/i,
  /disease|diabet|heart|pressure|mortal/i,
  /back pain/i,
  /\bburn/i,
  /\bfat\b/i,
  /recover/i,
  /injur/i,
  /\bfix/i,
  /\bheal/i,
  /\bhealthy\b|\bunhealthy\b/i,
  /\bsafe\b|danger/i,
  /\brisk\b/i,
  /\bscore\b|readiness|strain/i,
  /tone up|metabolism|detox|calorie|kcal/i,
  /you should|you need to|take it easy|must\b/i,
  /you missed|failed|streak|breaks today/i,
  /\bnormal\b/i,
  /!/,
];

describe('the desk break copy', () => {
  it('has its strings (each marked "App copy, new for sign-off" in copy.ts)', () => {
    expect(BREAK_KEYS.length).toBeGreaterThanOrEqual(20);
    expect(copy['break.row']).toBe('Desk break · 2–5 min');
    expect(copy['break.walk.title']).toBe('Walk for a few minutes');
    expect(copy['break.walk.why']).toBe('Long sitting adds up. Short walks help.');
    expect(copy['break.extras.title']).toBe('Extras, if you like');
    expect(copy['break.end.title']).toBe('Break done');
  });

  it.each(BREAK_KEYS)('%s: nothing from the avoid list', (key) => {
    // "readiness" is reserved for the Quick readiness check (health-copy §2): the held line names
    // that check and nothing else.
    const text = key === 'break.pushup.held' ? copy[key].replace(/the readiness check/, 'the check') : copy[key];
    for (const re of AVOID) expect(text).not.toMatch(re);
  });

  it('the held line names the readiness check plainly, with no alarm', () => {
    expect(copy['break.pushup.held']).toBe('Push-ups come back once the readiness check clears you.');
    expect(copy['break.pushup.held'].match(/readiness/gi)).toEqual(['readiness']);
    expect(copy['break.pushup.held']).toMatch(/the readiness check/);
    expect(copy['break.pushup.held']).not.toMatch(/doctor|warning|stop|held|danger|urgent|medical/i);
  });

  it("digits only in the row (2–5 min), the push-up dose and the ladder's rule (12, 2–3 left, under 8)", () => {
    const withDigits = BREAK_KEYS.filter((k) => /\d/.test(copy[k].replace(/\{[^}]+\}/g, '')));
    expect(withDigits.sort()).toEqual([
      'break.ladder.down',
      'break.ladder.up',
      'break.pushup.dose',
      'break.pushup.dose.a11y',
      'break.pushup.set',
      'break.row',
      'break.row.a11y',
    ]);
  });

  it('pain is left to the extra\'s stop rule: no break string names it', () => {
    expect(BREAK_KEYS.filter((k) => /pain|hurt|sore/i.test(copy[k]))).toEqual([]);
  });

  it('every new string is marked for sign-off in copy.ts', () => {
    const src: string = jest.requireActual<typeof import('fs')>('fs').readFileSync(require.resolve('../copy'), 'utf8');
    const block = src.slice(src.indexOf("'break.row'"), src.indexOf('} as const;'));
    for (const key of BREAK_KEYS) expect(block).toContain(`'${key}'`);
    const groups = block.split(/\n\s*\/\/ /).length - 1;
    expect((block.match(/App copy, new for sign-off/g) ?? []).length).toBe(groups);
  });
});
