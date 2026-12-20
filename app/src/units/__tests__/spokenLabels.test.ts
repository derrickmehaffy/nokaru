/**
 * Source guard (PM, from QA 2 on #904 and #906): a screen-reader label that carries a measure says it
 * in words, never as display text ("121 pounds, 54.9 kilograms", not "121.0 lb (54.9 kg)"). Every
 * `accessibilityLabel={…}` in the app's source is read here: one that calls a display helper must
 * wrap it in `spokenText(…)` or use the spoken helper instead (`show().spoken`, weightSpoken,
 * measureSpoken, spokenAmount).
 *
 * A label that reads a variable holding display text slips past a source check: keep labels built
 * from the spoken helpers where they're made.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..');

/** Helpers that give display text for a measure (units/display.ts, units/weight.ts and their users). */
const DISPLAY_HELPERS = [
  'weightText', 'weightFigureOrBoth', 'lengthText', 'signedWeight', 'formatMeasure', 'weightOther', 'signedWeightOther',
  // Units PR 2 (#906): water, distance, the profile's height
  'formatAmount', 'distanceText', 'heightText', 'systemFigure',
  // Units PR 3: gym lift weights
  'liftText',
  // HR zones (#929): the display copy that writes "bpm"
  'hrZonesCopy.own', 'maxHrCopy.value',
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

/** Each `accessibilityLabel={…}` expression in `src`, braces balanced. */
export function labelExpressions(src: string): string[] {
  const out: string[] = [];
  const re = /accessibilityLabel=\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
    }
    out.push(src.slice(start, i - 1));
  }
  return out;
}

/** "bpm" written into a label's text (QA 2 on #929): said as "beats per minute". A `bpm` variable is fine. */
export const writesBpm = (expr: string): boolean => /[\s}]bpm\b/.test(expr);

export const readsDisplayText = (expr: string): boolean =>
  writesBpm(expr) || (!expr.includes('spokenText(') && DISPLAY_HELPERS.some((h) => new RegExp(`\\b${h.replace('.', '\\.')}\\(`).test(expr)));

/**
 * In a file that shows measures (it imports the units layer), a label that is a bare `x.text` or
 * `x.value` passes shown text straight through (QA 2 on #904: Month in review's trend line).
 */
const SHOWS_MEASURES = /from '@\/units\//;
export const passesShownText = (expr: string, src: string): boolean =>
  (SHOWS_MEASURES.test(src) && /^\s*[A-Za-z_$][\w$]*\.(text|value)\s*$/.test(expr)) ||
  // Anywhere: a label never interpolates shown text (QA 2 on #926: the review's "${s.label}: ${s.text}"); carry a `.spoken`
  (!expr.includes('spokenText(') && /\$\{\s*[A-Za-z_$][\w$.]*\.text\s*\}/.test(expr));

describe('screen-reader labels say measures in words', () => {
  it('the check finds a display helper in a label, and lets the spoken forms through', () => {
    expect(readsDisplayText('`${date}: ${weightText(kg, prefs)}`')).toBe(true);
    expect(readsDisplayText('spokenText(cfmt("x", { w: signedWeight(kg, units, true) }))')).toBe(false);
    expect(readsDisplayText('`${date}: ${weightSpoken(kg, prefs)}`')).toBe(false);
    expect(labelExpressions('<A accessibilityLabel={`${a({ b: 1 })}`} />')).toEqual(['`${a({ b: 1 })}`']);
    const shows = "import { show } from '@/units/display';";
    expect(passesShownText('line.text', shows)).toBe(true);
    expect(passesShownText('spokenText(line.text)', shows)).toBe(false);
    expect(passesShownText('o.text', "import { x } from './y';")).toBe(false);
    expect(passesShownText('`${s.label}: ${s.text}`', "import { x } from './y';")).toBe(true);
    expect(passesShownText('`${s.label}: ${s.spoken}`', "import { x } from './y';")).toBe(false);
    expect(readsDisplayText('`Max ${n} bpm`')).toBe(true);
    expect(readsDisplayText('hrZonesCopy.own(own)')).toBe(true);
    expect(readsDisplayText('hrZonesCopy.ownSpoken(own)')).toBe(false);
    expect(readsDisplayText('`${bpm} beats per minute`')).toBe(false);
  });

  it('no label in the app is built from a measure’s display text', () => {
    const offenders = sourceFiles(ROOT).flatMap((file) => {
      const src = readFileSync(file, 'utf8');
      return labelExpressions(src)
        .filter((expr) => readsDisplayText(expr) || passesShownText(expr, src))
        .map((expr) => `${relative(ROOT, file)}: ${expr.replace(/\s+/g, ' ').slice(0, 120)}`);
    });
    expect(offenders).toEqual([]);
  });
});
