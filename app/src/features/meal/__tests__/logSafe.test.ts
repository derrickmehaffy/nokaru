/**
 * Warnings from the food screens never carry an error's message (Security on #563): a message can
 * hold what the user typed, a food's name or a server's text. Only a kind, a status and a code go
 * to the log.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { ApiError } from '@/api/client';

import { errorKind } from '../logSafe';

describe('errorKind', () => {
  it('an API error: its kind, status and code, never its message', () => {
    const e = new ApiError('invalid', { status: 422, body: { error: { details: { code: 'import_failed' } } }, message: 'Chicken curry for Sam' });
    expect(errorKind(e)).toBe('invalid 422 import_failed');
    expect(errorKind(new ApiError('offline', { message: 'secret' }))).toBe('offline');
  });

  it('any other error: its name only', () => {
    expect(errorKind(new TypeError('rice, 2 cups'))).toBe('TypeError');
    expect(errorKind(Object.assign(new Error('x'), { name: '' }))).toBe('Error');
  });

  it('anything else: a fixed word', () => {
    for (const v of ['typed text', 42, null, undefined, { message: 'x' }]) expect(errorKind(v)).toBe('error');
  });
});

describe('the food screens', () => {
  const ROOT = join(__dirname, '..', '..');
  const AREAS = ['meal', 'foods', 'usuals', 'leftovers', 'photo', 'recipes'];
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) return f === '__tests__' ? [] : files(p);
      return /\.tsx?$/.test(f) ? [p] : [];
    });

  it('every warning logs a fixed string and errorKind, never the error itself or its message', () => {
    const bad: string[] = [];
    for (const area of AREAS) {
      for (const file of files(join(ROOT, area))) {
        const src = readFileSync(file, 'utf8');
        // Each console call up to its closing ");" (calls may wrap lines)
        for (const m of src.matchAll(/console\.(warn|error|log)\(([\s\S]*?)\);/g)) {
          const args = m[2];
          if (/\.message\b/.test(args) || /,\s*e\s*\)?\s*$/.test(args) || /,\s*err(or)?\s*\)?\s*$/.test(args)) bad.push(`${file.slice(ROOT.length + 1)}: ${m[0].replace(/\s+/g, ' ')}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
