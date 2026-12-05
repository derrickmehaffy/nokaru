/**
 * The source fingerprint (scripts/source-fingerprint.mjs; docs/ops/production-branch.md §3a and
 * Security's conditions on #586): an include list, no symlinks, computed once at build time and
 * only read by /api/health; one script CI runs from a checkout to get the same value.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildSource, resetBuildCommit } from '../../src/lib/build-info';

const SERVER = path.join(__dirname, '..', '..');
const SCRIPT = path.join(SERVER, 'scripts', 'source-fingerprint.mjs');
type Entry = { path: string; sha256: string };
type Mod = {
  INCLUDE: string[];
  SKIP_DIRS: Set<string>;
  sourceFiles(root: string): string[];
  sourceFingerprint(root: string): string;
  sourceEntries(root: string): Entry[];
  fingerprintOf(entries: Entry[]): string;
  listLines(entries: Entry[]): string[];
};
let mod: Mod;
beforeAll(async () => {
  mod = (await import(SCRIPT)) as Mod;
});

const FORMAT = /^sha256:[0-9a-f]{64}$/;

/** A small server folder: an included file in each kind of place, and things that must not count. */
function fixture(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nokaru-src-'));
  const put = (rel: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
  };
  put('package.json', '{"name":"x"}');
  put('src/index.ts', 'export {};\n');
  put('src/api/a/b.ts', 'export const b = 1;\n');
  put('config/server.ts', 'export default {};\n');
  return dir;
}

describe('the fingerprint', () => {
  let dir: string;
  beforeEach(() => {
    dir = fixture();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is sha256: and 64 hex characters, and the same every time', () => {
    const one = mod.sourceFingerprint(dir);
    expect(one).toMatch(FORMAT);
    expect(mod.sourceFingerprint(dir)).toBe(one);
  });

  it('changes with one byte of an included file, a new included file, or a rename', () => {
    const base = mod.sourceFingerprint(dir);
    writeFileSync(path.join(dir, 'src/index.ts'), 'export {};\n ');
    expect(mod.sourceFingerprint(dir)).not.toBe(base);
    writeFileSync(path.join(dir, 'src/index.ts'), 'export {};\n');
    expect(mod.sourceFingerprint(dir)).toBe(base);
    writeFileSync(path.join(dir, 'config/new.ts'), '');
    expect(mod.sourceFingerprint(dir)).not.toBe(base);
    rmSync(path.join(dir, 'config/new.ts'));
    execFileSync('mv', [path.join(dir, 'src/api/a/b.ts'), path.join(dir, 'src/api/a/c.ts')]);
    expect(mod.sourceFingerprint(dir)).not.toBe(base);
  });

  it('files a host or the build adds never feed it: root files outside the list, build output, dependencies', () => {
    const base = mod.sourceFingerprint(dir);
    writeFileSync(path.join(dir, '.npmrc'), '//registry/:_authToken=x\n');
    writeFileSync(path.join(dir, '.env'), 'A=1\n');
    writeFileSync(path.join(dir, 'build-info.json'), '{}');
    for (const rel of ['dist/x.js', '.strapi/y.js', 'src/plugins/p/dist/z.js', 'src/plugins/p/node_modules/m/i.js', 'node_modules/n/i.js', 'types/generated/t.d.ts', 'public/uploads/u.png']) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), 'x');
    }
    expect(mod.sourceFingerprint(dir)).toBe(base);
  });

  it("Strapi Cloud's own config/env/production never feeds it; another env folder does (#686)", () => {
    const base = mod.sourceFingerprint(dir);
    mkdirSync(path.join(dir, 'config/env/production'), { recursive: true });
    writeFileSync(path.join(dir, 'config/env/production/database.js'), 'module.exports = {};\n');
    writeFileSync(path.join(dir, 'config/env/production/plugins.js'), 'module.exports = {};\n');
    expect(mod.sourceFingerprint(dir)).toBe(base);
    expect(mod.sourceFiles(dir).some((f) => f.startsWith('config/env/production'))).toBe(false);
    mkdirSync(path.join(dir, 'config/env/staging'), { recursive: true });
    writeFileSync(path.join(dir, 'config/env/staging/server.ts'), 'export default {};\n');
    expect(mod.sourceFingerprint(dir)).not.toBe(base);
  });

  it('symlinks are skipped, never followed (a file or a folder)', () => {
    const base = mod.sourceFingerprint(dir);
    const outside = mkdtempSync(path.join(tmpdir(), 'nokaru-out-'));
    writeFileSync(path.join(outside, 'secret.ts'), 'secret');
    symlinkSync(path.join(outside, 'secret.ts'), path.join(dir, 'src/link.ts'));
    symlinkSync(outside, path.join(dir, 'config/linked'));
    expect(mod.sourceFiles(dir)).not.toEqual(expect.arrayContaining(['src/link.ts']));
    expect(mod.sourceFingerprint(dir)).toBe(base);
    rmSync(outside, { recursive: true, force: true });
  });

  it('the CLI prints the same value as the function, for a folder given or its own', () => {
    expect(execFileSync(process.execPath, [SCRIPT, dir]).toString().trim()).toBe(mod.sourceFingerprint(dir));
    expect(execFileSync(process.execPath, [SCRIPT]).toString().trim()).toBe(mod.sourceFingerprint(SERVER));
  });

  it('--list prints a count and one line per hashed file, and the value rebuilt from those lines is the fingerprint', () => {
    const out = execFileSync(process.execPath, [SCRIPT, '--list', dir]).toString().trim().split('\n');
    const value = out.pop();
    expect(value).toBe(mod.sourceFingerprint(dir));
    expect(out[0]).toBe('[build-info] files 3');
    const files = out.slice(1).map((line) => {
      const m = /^\[build-info\] file ([0-9a-f]{64}) (.+)$/.exec(line);
      expect(m).not.toBeNull();
      return { path: m![2], sha256: m![1] };
    });
    expect(files.map((f) => f.path)).toEqual(mod.sourceFiles(dir));
    expect(files).toHaveLength(3);
    // The list is the value's own input: hashing the listed lines gives the fingerprint
    const rebuilt = `sha256:${createHash('sha256').update(files.map((f) => `${f.path}\0${f.sha256}\n`).join('')).digest('hex')}`;
    expect(rebuilt).toBe(value);
    expect(mod.fingerprintOf(mod.sourceEntries(dir))).toBe(value);
    // The folder may come before or after --list
    expect(execFileSync(process.execPath, [SCRIPT, dir, '--list']).toString()).toBe(execFileSync(process.execPath, [SCRIPT, '--list', dir]).toString());
  });

  it('a host that changes or adds a file differs from --list by exactly that line (and the count)', () => {
    const before = mod.listLines(mod.sourceEntries(dir));
    writeFileSync(path.join(dir, 'config/server.ts'), 'export default { host: 1 };\n');
    writeFileSync(path.join(dir, 'config/extra.ts'), '');
    const after = mod.listLines(mod.sourceEntries(dir));
    const changed = after.filter((line) => !before.includes(line));
    expect(changed.map((line) => line.replace(/ [0-9a-f]{64} /, ' <sha> '))).toEqual(['[build-info] files 4', '[build-info] file <sha> config/extra.ts', '[build-info] file <sha> config/server.ts']);
    expect(after.join('\n')).not.toContain('host: 1');
  });

  it('a folder that is not a server folder fails, with a non-zero exit, rather than hashing nothing', () => {
    const empty = mkdtempSync(path.join(tmpdir(), 'nokaru-empty-'));
    expect(() => mod.sourceFingerprint(empty)).toThrow();
    expect(() => execFileSync(process.execPath, [SCRIPT, empty], { stdio: 'pipe' })).toThrow();
    expect(() => execFileSync(process.execPath, [SCRIPT, path.join(empty, 'missing')], { stdio: 'pipe' })).toThrow();
    rmSync(empty, { recursive: true, force: true });
  });
});

describe('this repository', () => {
  it('hashes exactly the files git tracks under the include list: none missing, nothing untracked', () => {
    const tracked = execFileSync('git', ['ls-files', '-z', '--', ...mod.INCLUDE], { cwd: SERVER })
      .toString()
      .split('\0')
      .filter(Boolean)
      // A tracked symlink is skipped by design
      .filter((rel) => !execFileSync('git', ['ls-files', '-s', '--', rel], { cwd: SERVER }).toString().startsWith('120000'))
      // A tracked file deleted in this working tree isn't there to hash
      .filter((rel) => existsSync(path.join(SERVER, rel)))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const hashed = mod.sourceFiles(SERVER);
    const untracked = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard', '--', ...mod.INCLUDE], { cwd: SERVER }).toString().split('\0').filter(Boolean);
    // New files a developer hasn't added yet are fine locally; nothing ignored (build output) may count
    expect(hashed.filter((rel) => !tracked.includes(rel) && !untracked.includes(rel))).toEqual([]);
    expect(tracked.filter((rel) => !hashed.includes(rel))).toEqual([]);
  });

  it('the include list is exactly the server\'s runtime paths, and each one that exists feeds the value', () => {
    // A path dropped from the list would let production run code the fingerprint never covered
    expect(mod.INCLUDE).toEqual(['src', 'config', 'database', 'providers', 'data', 'tsconfig.json']);
    const hashed = mod.sourceFiles(SERVER);
    for (const entry of mod.INCLUDE) {
      if (!existsSync(path.join(SERVER, entry))) continue;
      expect({ entry, hashed: hashed.some((rel) => rel === entry || rel.startsWith(`${entry}/`)) }).toEqual({ entry, hashed: true });
    }
  });

  it('the seed data feeds it: a change to data/recipes.json changes the value', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nokaru-data-'));
    mkdirSync(path.join(dir, 'data'));
    writeFileSync(path.join(dir, 'package.json'), '{}');
    writeFileSync(path.join(dir, 'data', 'recipes.json'), '[]');
    const base = mod.sourceFingerprint(dir);
    writeFileSync(path.join(dir, 'data', 'recipes.json'), '[{}]');
    expect(mod.sourceFingerprint(dir)).not.toBe(base);
    rmSync(dir, { recursive: true, force: true });
  });

  it("never hashes the files Strapi Cloud rewrites or writes: package.json, package-lock.json, config/env/production/ (#686)", () => {
    // Removing this guard needs the PM's decision: Cloud changes these, so verify could never pass
    const hashed = mod.sourceFiles(SERVER);
    expect(hashed.filter((rel) => rel === 'package.json' || rel === 'package-lock.json' || rel === 'config/env/production' || rel.startsWith('config/env/production/'))).toEqual([]);
    expect(mod.INCLUDE.filter((entry) => ['package.json', 'package-lock.json'].includes(entry) || entry.startsWith('config/env/production'))).toEqual([]);
    // In a folder that has all three, they change nothing
    const dir = mkdtempSync(path.join(tmpdir(), 'nokaru-host-'));
    try {
      mkdirSync(path.join(dir, 'src'));
      writeFileSync(path.join(dir, 'package.json'), '{"name":"x"}');
      writeFileSync(path.join(dir, 'src', 'index.ts'), 'export {};\n');
      const base = mod.sourceFingerprint(dir);
      writeFileSync(path.join(dir, 'package.json'), '{"name":"x","dependencies":{"added-by-host":"1.0.0"}}');
      writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3}');
      mkdirSync(path.join(dir, 'config', 'env', 'production'), { recursive: true });
      writeFileSync(path.join(dir, 'config', 'env', 'production', 'plugins.js'), 'module.exports = {};\n');
      expect(mod.sourceFingerprint(dir)).toBe(base);
      expect(mod.sourceFiles(dir)).toEqual(['src/index.ts']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('includes the server code and config, and never build-info.json, .npmrc or tests', () => {
    const hashed = mod.sourceFiles(SERVER);
    expect(hashed).toEqual(expect.arrayContaining(['tsconfig.json', 'config/server.ts', 'src/index.ts', 'data/recipes.json']));
    expect(hashed.some((rel) => rel.startsWith('tests/') || rel.startsWith('scripts/') || rel === 'build-info.json' || rel.endsWith('.npmrc'))).toBe(false);
    expect(hashed.some((rel) => rel.split('/').some((part) => mod.SKIP_DIRS.has(part)))).toBe(false);
  });
});

describe('buildSource (what /api/health reads)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'nokaru-build-'));
    resetBuildCommit();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    resetBuildCommit();
  });

  it('reads the value the build stored, once', () => {
    const value = `sha256:${'a'.repeat(64)}`;
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: 'unknown', source: value }));
    expect(buildSource(dir)).toBe(value);
    // Read once: a later change to the file isn't seen until a restart
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ source: `sha256:${'b'.repeat(64)}` }));
    expect(buildSource(dir)).toBe(value);
  });

  it.each([['no file', null], ['broken JSON', '{nope'], ['no source', '{"commit":"1aba4b0"}'], ['not 64 hex', '{"source":"ABC"}'], ['upper case', `{"source":"sha256:${'A'.repeat(64)}"}`], ['no prefix', `{"source":"${'a'.repeat(64)}"}`]])(
    '"unknown" with %s',
    (_label, body) => {
      if (body !== null) writeFileSync(path.join(dir, 'build-info.json'), body);
      expect(buildSource(dir)).toBe('unknown');
    }
  );

  it('the build script stores the fingerprint of the folder it builds', () => {
    const app = fixture();
    mkdirSync(path.join(app, 'scripts'));
    for (const f of ['write-build-info.mjs', 'source-fingerprint.mjs']) writeFileSync(path.join(app, 'scripts', f), readFileSync(path.join(SERVER, 'scripts', f)));
    execFileSync(process.execPath, [path.join(app, 'scripts', 'write-build-info.mjs')], { cwd: app, env: { PATH: process.env.PATH ?? '', GIT_CEILING_DIRECTORIES: path.dirname(app) } });
    const info = JSON.parse(readFileSync(path.join(app, 'build-info.json'), 'utf8')) as { source: string };
    expect(info.source).toBe(mod.sourceFingerprint(app));
    // Writing build-info.json didn't change it
    expect(mod.sourceFingerprint(app)).toBe(info.source);
    rmSync(app, { recursive: true, force: true });
  });
});
