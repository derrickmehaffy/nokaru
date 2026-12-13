import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ARCHIVE_FILE, buildCommit, buildSourceParts, COMMIT_VARIABLES, resetBuildCommit, shortSha } from '../../src/lib/build-info';

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'write-build-info.mjs');
const FINGERPRINT_SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'source-fingerprint.mjs');
/** A test identity, with signing and hooks off so a developer's global git config can't fail a test commit. */
const GIT_ID = ['-c', 'user.email=t@example.test', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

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

  it('sourceParts: read from build-info.json as written; null when absent or any part is malformed', () => {
    const part = { files: 2, sha256: 'a'.repeat(64) };
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '1aba4b0', sourceParts: { src: part, 'src/api': { ...part, extra: 'x' } } }));
    expect(buildSourceParts(dir)).toEqual({ src: part, 'src/api': part });
    for (const bad of [undefined, null, [], {}, { src: { files: 0, sha256: 'a'.repeat(64) } }, { src: { files: 1, sha256: 'xyz' } }, { src: 'x' }, { ['x'.repeat(301)]: part }]) {
      resetBuildCommit();
      writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '1aba4b0', sourceParts: bad }));
      expect(buildSourceParts(dir)).toBeNull();
    }
    resetBuildCommit();
    rmSync(path.join(dir, 'build-info.json'));
    expect(buildSourceParts(dir)).toBeNull();
    // At most 2000 parts (QA 3 on #686)
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, part]));
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ sourceParts: many(2000) }));
    expect(Object.keys(buildSourceParts(dir) ?? {})).toHaveLength(2000);
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ sourceParts: many(2001) }));
    expect(buildSourceParts(dir)).toBeNull();
  });

  it('the build writes sourceParts equal to --parts, and they add up to the fingerprint\'s files', () => {
    const appDir = mkdtempSync(path.join(tmpdir(), 'nokaru-app-'));
    try {
      execFileSync('mkdir', ['-p', path.join(appDir, 'src', 'api', 'a'), path.join(appDir, 'config'), path.join(appDir, 'scripts')]);
      writeFileSync(path.join(appDir, 'package.json'), '{"name":"x"}');
      writeFileSync(path.join(appDir, 'src', 'index.ts'), 'export {};\n');
      writeFileSync(path.join(appDir, 'src', 'api', 'a', 'b.ts'), 'export const b = 1;\n');
      writeFileSync(path.join(appDir, 'config', 'server.ts'), 'export default {};\n');
      writeFileSync(path.join(appDir, 'scripts', 'write-build-info.mjs'), readFileSync(SCRIPT));
      writeFileSync(path.join(appDir, 'scripts', 'source-fingerprint.mjs'), readFileSync(FINGERPRINT_SCRIPT));
      execFileSync(process.execPath, [path.join(appDir, 'scripts', 'write-build-info.mjs')], { cwd: appDir, env: { PATH: '', HOME: process.env.HOME ?? '' } });
      const info = JSON.parse(readFileSync(path.join(appDir, 'build-info.json'), 'utf8')) as { source: string; sourceParts: Record<string, { files: number; sha256: string }> };
      const cli = JSON.parse(execFileSync(process.execPath, [FINGERPRINT_SCRIPT, '--parts', appDir]).toString()) as typeof info;
      expect(info.sourceParts).toEqual(cli.sourceParts);
      expect(info.source).toBe(cli.source);
      expect(Object.keys(info.sourceParts)).toEqual(['config', 'config/server.ts', 'src', 'src/api', 'src/api/a', 'src/index.ts']);
      expect(info.sourceParts['src/api/a'].files).toBe(1);
      expect(info.sourceParts.src.files).toBe(2);
      // A part's hash is health.md's formula: SHA-256 of its own entries' `<path>\0<sha256>\n` lines,
      // rebuilt here from --list (QA 3 on #686), so a rename changes it
      const listed = execFileSync(process.execPath, [FINGERPRINT_SCRIPT, '--list', appDir])
        .toString()
        .split('\n')
        .map((line) => /^\[build-info\] file ([0-9a-f]{64}) (.+)$/.exec(line))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => ({ path: m[2], sha256: m[1] }));
      const partHash = (prefix: string) =>
        createHash('sha256')
          .update(listed.filter((e) => e.path === prefix || e.path.startsWith(`${prefix}/`)).map((e) => `${e.path}\0${e.sha256}\n`).join(''))
          .digest('hex');
      for (const key of Object.keys(info.sourceParts)) expect([key, info.sourceParts[key].sha256]).toEqual([key, partHash(key)]);
      // The top-level parts cover every file once
      const total = ['config', 'src'].reduce((n, k) => n + info.sourceParts[k].files, 0);
      expect(total).toBe(3);
      // A change inside src/api/a changes exactly its chain of parts
      writeFileSync(path.join(appDir, 'src', 'api', 'a', 'b.ts'), 'export const b = 2;\n');
      const after = (JSON.parse(execFileSync(process.execPath, [FINGERPRINT_SCRIPT, '--parts', appDir]).toString()) as typeof info).sourceParts;
      const changed = Object.keys(after).filter((k) => after[k].sha256 !== info.sourceParts[k].sha256);
      expect(changed).toEqual(['src', 'src/api', 'src/api/a']);
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('reads build-info.json', () => {
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '1aba4b0' }));
    expect(buildCommit(dir)).toBe('1aba4b0');
  });

  it('"unknown" with no file, a broken file, or a commit that is not a SHA', () => {
    expect(buildCommit(dir, {})).toBe('unknown');
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), '{not json');
    expect(buildCommit(dir, {})).toBe('unknown');
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '<script>' }));
    expect(buildCommit(dir, {})).toBe('unknown');
  });

  it('else a commit variable of the running environment, cut to 7 characters', () => {
    expect(buildCommit(dir, { SOURCE_COMMIT: 'ABCDEF1234567890abcdef1234567890abcdef12' })).toBe('abcdef1');
    resetBuildCommit();
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: 'unknown' }));
    expect(buildCommit(dir, { GITHUB_SHA: '1aba4b0' })).toBe('1aba4b0');
  });

  it('the file wins over a variable, and a variable that is not a SHA is never returned', () => {
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '1aba4b0' }));
    expect(buildCommit(dir, { COMMIT_SHA: 'abcdef1' })).toBe('1aba4b0');
    resetBuildCommit();
    rmSync(path.join(dir, 'build-info.json'));
    expect(buildCommit(dir, { COMMIT_SHA: 'secret-token-value', GIT_COMMIT: '<b>x</b>' })).toBe('unknown');
  });

  it('else commit-archive.txt (a GitHub archive), before a variable; its checkout placeholder is never a SHA', () => {
    writeFileSync(path.join(dir, ARCHIVE_FILE), 'ABCDEF1234567890abcdef1234567890abcdef12\n');
    expect(buildCommit(dir, { COMMIT_SHA: '1aba4b0' })).toBe('abcdef1');
    resetBuildCommit();
    writeFileSync(path.join(dir, ARCHIVE_FILE), '$Format:%H$\n');
    expect(buildCommit(dir, { COMMIT_SHA: '1aba4b0' })).toBe('1aba4b0');
    resetBuildCommit();
    expect(buildCommit(dir, {})).toBe('unknown');
  });

  it('build-info.json wins over commit-archive.txt when they differ', () => {
    writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit: '1aba4b0' }));
    writeFileSync(path.join(dir, ARCHIVE_FILE), 'abcdef1234567890abcdef1234567890abcdef12\n');
    expect(buildCommit(dir, {})).toBe('1aba4b0');
  });

  it('the repo\'s own commit-archive.txt is the placeholder, marked export-subst', () => {
    const root = path.join(__dirname, '..', '..');
    expect(readFileSync(path.join(root, ARCHIVE_FILE), 'utf8')).toBe('$Format:%H$\n');
    expect(readFileSync(path.join(root, '.gitattributes'), 'utf8')).toMatch(/^commit-archive\.txt export-subst$/m);
    expect(readFileSync(SCRIPT, 'utf8')).toContain(`const ARCHIVE_FILE = '${ARCHIVE_FILE}'`);
  });

  it('checks the same variables as the build script', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    const list = /const CANDIDATES = \[([^\]]*)\]/.exec(script)?.[1] ?? '';
    expect([...list.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])).toEqual([...COMMIT_VARIABLES]);
  });
});

describe('scripts/write-build-info.mjs never breaks the build', () => {
  /** Runs the script as a copy inside `appDir/scripts`, so it writes there. */
  const run = (env: Record<string, string>, withGit: boolean, hideGit = false, packRefs = false) => {
    const appDir = mkdtempSync(path.join(tmpdir(), 'nokaru-app-'));
    const scripts = path.join(appDir, 'scripts');
    execFileSync('mkdir', ['-p', scripts]);
    writeFileSync(path.join(scripts, 'write-build-info.mjs'), readFileSync(SCRIPT));
    writeFileSync(path.join(scripts, 'source-fingerprint.mjs'), readFileSync(FINGERPRINT_SCRIPT));
    if (withGit) {
      execFileSync('git', ['init', '-q'], { cwd: appDir });
      execFileSync('git', [...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: appDir });
      if (packRefs) execFileSync('git', ['pack-refs', '--all', '--prune'], { cwd: appDir });
    }
    const expected = withGit ? execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: appDir }).toString().trim() : null;
    const out = execFileSync(process.execPath, [path.join(scripts, 'write-build-info.mjs')], {
      cwd: appDir,
      // hideGit: a PATH without git, like a build image that has the checkout but no git binary
      env: { PATH: hideGit ? '' : (process.env.PATH ?? ''), HOME: process.env.HOME ?? '', GIT_CEILING_DIRECTORIES: path.dirname(appDir), ...env },
    }).toString();
    const file = path.join(appDir, 'build-info.json');
    const info = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { commit: string }) : null;
    rmSync(appDir, { recursive: true, force: true });
    return { out, info, expected };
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

  it('else the .git files, when there is no git binary', () => {
    const { out, info, expected } = run({}, true, true);
    expect(info?.commit).toBe(expected);
    expect(out).toContain('(git files)');
  });

  it('reads a packed ref too', () => {
    const { out, info, expected } = run({}, true, true, true);
    expect(info?.commit).toBe(expected);
    expect(out).toContain('(git files)');
  });

  /** Runs the script copied into `appDir/scripts` with no git on PATH, so only the .git files can answer. */
  const runFilesOnly = (appDir: string) => {
    const scripts = path.join(appDir, 'scripts');
    execFileSync('mkdir', ['-p', scripts]);
    writeFileSync(path.join(scripts, 'write-build-info.mjs'), readFileSync(SCRIPT));
    writeFileSync(path.join(scripts, 'source-fingerprint.mjs'), readFileSync(FINGERPRINT_SCRIPT));
    // The ceiling keeps the walk inside appDir, as `run` does: a TMPDIR inside a checkout (COMMON §5's
    // .scratch) would otherwise be read as that checkout
    const out = execFileSync(process.execPath, [path.join(scripts, 'write-build-info.mjs')], { cwd: appDir, env: { PATH: '', HOME: process.env.HOME ?? '', GIT_CEILING_DIRECTORIES: path.dirname(appDir) } }).toString();
    return { out, info: JSON.parse(readFileSync(path.join(appDir, 'build-info.json'), 'utf8')) as { commit: string } };
  };

  it('the build log lists every fingerprinted file with its hash, exactly as --list does, and no file content or variable', () => {
    const appDir = mkdtempSync(path.join(tmpdir(), 'nokaru-app-'));
    try {
      execFileSync('mkdir', ['-p', path.join(appDir, 'src'), path.join(appDir, 'config'), path.join(appDir, 'scripts')]);
      writeFileSync(path.join(appDir, 'package.json'), '{"name":"x"}');
      writeFileSync(path.join(appDir, 'src', 'index.ts'), 'export const marker = "file-content-marker";\n');
      writeFileSync(path.join(appDir, 'config', 'server.ts'), 'export default {};\n');
      writeFileSync(path.join(appDir, 'scripts', 'write-build-info.mjs'), readFileSync(SCRIPT));
      writeFileSync(path.join(appDir, 'scripts', 'source-fingerprint.mjs'), readFileSync(FINGERPRINT_SCRIPT));
      const log = execFileSync(process.execPath, [path.join(appDir, 'scripts', 'write-build-info.mjs')], {
        cwd: appDir,
        env: { PATH: '', HOME: process.env.HOME ?? '', NOKARU_TEST_SECRET: 'variable-value-marker' },
      }).toString();
      const listed = execFileSync(process.execPath, [FINGERPRINT_SCRIPT, '--list', appDir]).toString().trim().split('\n');
      const value = listed.pop();
      const logged = log.split('\n').filter((line) => /^\[build-info\] files? /.test(line));
      expect(logged).toEqual(listed);
      expect(logged).toHaveLength(3);
      expect((JSON.parse(readFileSync(path.join(appDir, 'build-info.json'), 'utf8')) as { source: string }).source).toBe(value);
      expect(log).not.toContain('file-content-marker');
      expect(log).not.toContain('variable-value-marker');
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('a HEAD ref that climbs out of the .git directory ("..") is never followed', () => {
    const appDir = mkdtempSync(path.join(tmpdir(), 'nokaru-app-'));
    try {
      execFileSync('mkdir', ['-p', path.join(appDir, '.git', 'refs', 'heads'), path.join(appDir, 'outside')]);
      // A planted "ref" outside .git holding a valid-looking SHA
      writeFileSync(path.join(appDir, 'outside', 'evil'), 'abcdef1234567890abcdef1234567890abcdef12\n');
      writeFileSync(path.join(appDir, '.git', 'HEAD'), 'ref: refs/../../outside/evil\n');
      expect(runFilesOnly(appDir).info.commit).toBe('unknown');
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('a linked worktree: follows its gitdir file and the shared refs (commondir)', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nokaru-repo-'));
    try {
      const main = path.join(base, 'main');
      const linked = path.join(base, 'linked');
      execFileSync('mkdir', ['-p', main]);
      execFileSync('git', ['init', '-q'], { cwd: main });
      execFileSync('git', [...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: main });
      execFileSync('git', ['worktree', 'add', '-q', '-b', 'side', linked], { cwd: main });
      const expected = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: linked }).toString().trim();
      const { out, info } = runFilesOnly(linked);
      expect(info.commit).toBe(expected);
      expect(out).toContain('(git files)');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('else commit-archive.txt as `git archive` writes it, with no .git at all', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nokaru-arch-'));
    try {
      const repo = path.join(base, 'repo');
      const out = path.join(base, 'out');
      execFileSync('mkdir', ['-p', repo, out]);
      const root = path.join(__dirname, '..', '..');
      writeFileSync(path.join(repo, ARCHIVE_FILE), readFileSync(path.join(root, ARCHIVE_FILE)));
      writeFileSync(path.join(repo, '.gitattributes'), readFileSync(path.join(root, '.gitattributes')));
      execFileSync('git', ['init', '-q'], { cwd: repo });
      execFileSync('git', ['add', '.'], { cwd: repo });
      execFileSync('git', [...GIT_ID, 'commit', '-q', '-m', 'x'], { cwd: repo });
      const expected = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: repo }).toString().trim();
      const tar = path.join(base, 'src.tar');
      execFileSync('git', ['archive', '-o', tar, 'HEAD'], { cwd: repo });
      execFileSync('tar', ['-xf', tar, '-C', out]);
      expect(existsSync(path.join(out, '.git'))).toBe(false);
      const { out: log, info } = runFilesOnly(out);
      expect(info.commit).toBe(expected);
      expect(log).toContain('(archive)');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('the archive file wins over git: an archive extracted inside another checkout reports its own commit', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nokaru-nest-'));
    try {
      const outer = path.join(base, 'outer');
      const appDir = path.join(outer, 'app');
      execFileSync('mkdir', ['-p', path.join(appDir, 'scripts')]);
      execFileSync('git', ['init', '-q'], { cwd: outer });
      execFileSync('git', [...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'outer'], { cwd: outer });
      const outerSha = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: outer }).toString().trim();
      writeFileSync(path.join(appDir, ARCHIVE_FILE), 'abcdef1234567890abcdef1234567890abcdef12\n');
      writeFileSync(path.join(appDir, 'scripts', 'write-build-info.mjs'), readFileSync(SCRIPT));
      writeFileSync(path.join(appDir, 'scripts', 'source-fingerprint.mjs'), readFileSync(FINGERPRINT_SCRIPT));
      const log = execFileSync(process.execPath, [path.join(appDir, 'scripts', 'write-build-info.mjs')], {
        cwd: appDir,
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', GIT_CEILING_DIRECTORIES: base },
      }).toString();
      const info = JSON.parse(readFileSync(path.join(appDir, 'build-info.json'), 'utf8')) as { commit: string };
      expect(info.commit).toBe('abcdef1');
      expect(info.commit).not.toBe(outerSha);
      expect(log).toContain('(archive)');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('in a checkout the placeholder is skipped and git answers', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nokaru-ph-'));
    try {
      execFileSync('mkdir', ['-p', path.join(base, 'scripts')]);
      writeFileSync(path.join(base, ARCHIVE_FILE), '$Format:%H$\n');
      execFileSync('git', ['init', '-q'], { cwd: base });
      execFileSync('git', [...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: base });
      const expected = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: base }).toString().trim();
      writeFileSync(path.join(base, 'scripts', 'write-build-info.mjs'), readFileSync(SCRIPT));
      writeFileSync(path.join(base, 'scripts', 'source-fingerprint.mjs'), readFileSync(FINGERPRINT_SCRIPT));
      const log = execFileSync(process.execPath, [path.join(base, 'scripts', 'write-build-info.mjs')], {
        cwd: base,
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', GIT_CEILING_DIRECTORIES: path.dirname(base) },
      }).toString();
      expect((JSON.parse(readFileSync(path.join(base, 'build-info.json'), 'utf8')) as { commit: string }).commit).toBe(expected);
      expect(log).toContain('(git)');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('the .git walk stops at GIT_CEILING_DIRECTORIES, as git does: a copy inside another checkout isn’t read as it', () => {
    const outer = mkdtempSync(path.join(tmpdir(), 'nokaru-outer-'));
    try {
      const SHA = 'abcdef0123456789abcdef0123456789abcdef01';
      execFileSync('mkdir', ['-p', path.join(outer, '.git'), path.join(outer, 'app')]);
      writeFileSync(path.join(outer, '.git', 'HEAD'), `${SHA}\n`);
      const appDir = path.join(outer, 'app');
      // runFilesOnly's ceiling is appDir's parent: the outer checkout is out of reach
      expect(runFilesOnly(appDir).info.commit).toBe('unknown');
      // Without the ceiling the walk finds it
      execFileSync(process.execPath, [path.join(appDir, 'scripts', 'write-build-info.mjs')], { cwd: appDir, env: { PATH: '', HOME: process.env.HOME ?? '', GIT_CEILING_DIRECTORIES: path.dirname(outer) } });
      expect((JSON.parse(readFileSync(path.join(appDir, 'build-info.json'), 'utf8')) as { commit: string }).commit).toBe(SHA.slice(0, 7));
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('the checkout placeholder alone gives "unknown"', () => {
    const appDir = mkdtempSync(path.join(tmpdir(), 'nokaru-app-'));
    try {
      writeFileSync(path.join(appDir, ARCHIVE_FILE), '$Format:%H$\n');
      expect(runFilesOnly(appDir).info.commit).toBe('unknown');
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('else "unknown", and the script still succeeds (exit 0)', () => {
    const { info } = run({ COMMIT_SHA: 'not-a-sha' }, false);
    expect(info?.commit).toBe('unknown');
  });
});
