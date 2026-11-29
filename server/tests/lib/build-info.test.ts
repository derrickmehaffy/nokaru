import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildCommit, resetBuildCommit, shortSha } from '../../src/lib/build-info';

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'write-build-info.mjs');

describe('shortSha', () => {
  it('keeps 7 lower-case hex characters of a 7–40 character SHA, refuses anything else', () => {
    expect(shortSha('A1B2C3D4E5F60718293a4b5c6d7e8f9012345678')).toBe('a1b2c3d');
    expect(shortSha(' 1aba4b0\n')).toBe('1aba4b0');
    for (const bad of ['', 'abc', 'not-a-sha!', 'g1b2c3d', undefined, 42, '1'.repeat(41)]) expect(shortSha(bad)).toBeNull();
  });
});

describe('buildCommit (what /api/health reads)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'nokaru-build-'));
    resetBuildCommit();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    resetBuildCommit();
  });

  it('reads build-info.json', () => {
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '1aba4b0' }));
    expect(buildCommit(dir)).toBe('1aba4b0');
  });

  it('"unknown" with no file, a broken file, or a commit that is not a SHA', () => {
    expect(buildCommit(dir)).toBe('unknown');
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), '{not json');
    expect(buildCommit(dir)).toBe('unknown');
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '<script>' }));
    expect(buildCommit(dir)).toBe('unknown');
  });
});

describe('scripts/write-build-info.mjs never breaks the build', () => {
  /** Runs the script as a copy inside `appDir/scripts`, so it writes there. */
  const run = (env: Record<string, string>, withGit: boolean) => {
    const appDir = mkdtempSync(path.join(tmpdir(), 'nokaru-app-'));
    const scripts = path.join(appDir, 'scripts');
    execFileSync('mkdir', ['-p', scripts]);
    writeFileSync(path.join(scripts, 'write-build-info.mjs'), readFileSync(SCRIPT));
    if (withGit) {
      execFileSync('git', ['init', '-q'], { cwd: appDir });
      execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: appDir });
    }
    const out = execFileSync('node', [path.join(scripts, 'write-build-info.mjs')], {
      cwd: appDir,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', GIT_CEILING_DIRECTORIES: path.dirname(appDir), ...env },
    }).toString();
    const file = path.join(appDir, 'build-info.json');
    const info = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { commit: string }) : null;
    rmSync(appDir, { recursive: true, force: true });
    return { out, info };
  };

  it('a commit variable wins, and only its name is logged', () => {
    const { out, info } = run({ COMMIT_SHA: 'ABCDEF1234567890abcdef1234567890abcdef12' }, false);
    expect(info?.commit).toBe('abcdef1');
    expect(out).toContain('COMMIT_SHA');
    expect(out).not.toContain('ABCDEF1234567890');
  });

  it('else git', () => {
    const { info } = run({}, true);
    expect(info?.commit).toMatch(/^[0-9a-f]{7}$/);
  });

  it('else "unknown", and the script still succeeds (exit 0)', () => {
    const { info } = run({ COMMIT_SHA: 'not-a-sha' }, false);
    expect(info?.commit).toBe('unknown');
  });
});
