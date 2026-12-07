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

  // Each argument is a string literal or errorKind(...): no `${e}`, no e.name, no message, no error.
  // The one exception is the barcode decoder's typed code (BarcodeDecodeError, a fixed union).
  const ARG = String.raw`(?:'(?:[^'\\\n]|\\.)*'|errorKind\([\w.]*\)|r\.error)`;
  const SAFE = new RegExp(`^\\s*${ARG}(?:\\s*,\\s*${ARG})*\\s*,?\\s*$`);

  /** Each console call's arguments, up to its own closing parenthesis (calls may wrap lines or sit inside a callback). */
  const consoleArgs = (src: string): string[] =>
    [...src.matchAll(/console\.(?:warn|error|log|info|debug)\(/g)].map((m) => {
      const start = m.index + m[0].length;
      let depth = 1;
      let quote: string | null = null;
      for (let i = start; i < src.length; i++) {
        const c = src[i];
        if (quote) {
          if (c === '\\') i++;
          else if (c === quote) quote = null;
        } else if (c === "'" || c === '"' || c === '`') quote = c;
        else if (c === '(') depth++;
        else if (c === ')' && --depth === 0) return src.slice(start, i);
      }
      return src.slice(start);
    });

  it('the rule itself: fixed strings and errorKind pass, anything carrying the error fails', () => {
    for (const ok of ["'meal: x'", "'meal: x', errorKind(e)", "'a', 'b'", "\n  'meal: x',\n  errorKind(err),\n", "'auth: the other account\\'s data', errorKind(e)"]) expect(SAFE.test(ok)).toBe(true);
    for (const no of ["'x', e", "'x', err", "'x', error", "'x', e.message", "'x', e.name", "`x ${e}`", "'x', `${e}`", "'x', String(e)", "'x', errorKind(e), e", "'x', JSON.stringify(e)"]) expect(SAFE.test(no)).toBe(false);
  });

  it('every console call logs fixed strings and errorKind, never the error itself or its message', () => {
    const bad: string[] = [];
    for (const area of AREAS) {
      for (const file of files(join(ROOT, area))) {
        const src = readFileSync(file, 'utf8');
        for (const args of consoleArgs(src)) {
          if (!SAFE.test(args)) bad.push(`${file.slice(ROOT.length + 1)}: console(${args.replace(/\s+/g, ' ')})`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  // Beyond the food screens (Security's nits on #639, #666): sign-in and tokens, Changes by Claude's
  // sync after an undo, and Today's logging and retry. An error there can carry a meal's text too.
  it('so do auth, Changes by Claude and Today', () => {
    const bad: string[] = [];
    for (const file of ['../auth/state.ts', 'claudeAccess/ChangesScreen.tsx', 'today/TodayScreen.tsx']) {
      const calls = consoleArgs(readFileSync(join(ROOT, file), 'utf8'));
      expect(calls.length).toBeGreaterThan(0);
      for (const args of calls) if (!SAFE.test(args)) bad.push(`${file}: console(${args.replace(/\s+/g, ' ')})`);
    }
    expect(bad).toEqual([]);
  });
});
