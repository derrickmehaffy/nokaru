// Run with: node --test scripts/ready-for-qa.test.mjs
// Runs scripts/ready-for-qa.sh in throwaway git repos (a bare "origin" and a branch off its main),
// with a fake `gh` on PATH, so nothing touches GitHub. Covers the shellcheck step (#405: shell
// warnings that only the non-required release-tools job caught). Needs git and shellcheck.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./ready-for-qa.sh', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const CLEAN = '#!/usr/bin/env bash\nset -eu\necho "ok"\n';
const WARN_CD = '#!/usr/bin/env bash\ncd /nowhere\necho hi\n'; // SC2164 (warning)
const WARN_2192 = '#!/usr/bin/env bash\ndeclare -A a=([k]= )\necho "${a[k]}"\n'; // SC2192, the #405 case
const INFO_ONLY = '#!/usr/bin/env bash\necho $1\n'; // SC2086 is info: below -S warning

let base;
let fakeBin;
const env = () => ({
  ...process.env,
  PATH: `${fakeBin}:${process.env.PATH}`,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
});

before(() => {
  base = mkdtempSync(join(tmpdir(), 'ready-for-qa-test-'));
  fakeBin = join(base, 'bin');
  mkdirSync(fakeBin);
  // gh can't see a PR for a local repo: the script then leaves GitHub's state out
  writeFileSync(join(fakeBin, 'gh'), '#!/usr/bin/env bash\nexit 1\n');
  chmodSync(join(fakeBin, 'gh'), 0o755);
});
after(() => rmSync(base, { recursive: true, force: true }));

const write = (root, files) => {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
};

/**
 * A repo whose main has `main` files and a `feature` branch that adds/changes `branch` files and
 * deletes `remove`. Returns the work tree path.
 */
function fixture({ main = {}, branch = {}, remove = [] } = {}) {
  const root = mkdtempSync(join(base, 'repo-'));
  const git = (...args) => execFileSync('git', args, { cwd: join(root, 'work'), env: env(), stdio: 'pipe' });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(root, 'origin.git')], { env: env() });
  execFileSync('git', ['init', '-q', '-b', 'main', join(root, 'work')], { env: env() });
  const work = join(root, 'work');
  // The hygiene step runs these from the repo root
  for (const f of ['tracked-files.mjs', 'tracked-files.test.mjs']) {
    mkdirSync(join(work, '.github/scripts'), { recursive: true });
    copyFileSync(join(REPO, '.github/scripts', f), join(work, '.github/scripts', f));
  }
  write(work, { 'README.md': 'fixture\n', ...main });
  git('add', '-A');
  git('commit', '-q', '-m', 'main');
  git('remote', 'add', 'origin', join(root, 'origin.git'));
  git('push', '-q', '-u', 'origin', 'main');
  git('checkout', '-q', '-b', 'feature');
  write(work, branch);
  for (const f of remove) git('rm', '-q', f);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'feature');
  return work;
}

/** Runs ready-for-qa.sh in `cwd`; returns { status, out } (stdout and stderr together). */
function run(cwd, extraEnv = {}) {
  const r = spawnSync('bash', [SCRIPT], { cwd, env: { ...env(), ...extraEnv }, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('ready-for-qa shellcheck step', () => {
  it('passes a branch whose changed .sh files are clean, and says how many it checked', () => {
    const r = run(fixture({ branch: { 'scripts/a.sh': CLEAN, 'docs/x.md': 'x\n' } }));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /ready-for-qa: PASS feature@\w+ .*shellcheck: ok \(1 file\(s\)\)/);
  });

  it('fails on a warning in a changed .sh file (SC2164), naming the file and the rule', () => {
    const r = run(fixture({ branch: { 'scripts/a.sh': CLEAN, 'server/scripts/b.sh': WARN_CD } }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /server\/scripts\/b\.sh/);
    assert.match(r.out, /SC2164/);
    assert.match(r.out, /ready-for-qa: FAIL feature@\w+ .*shellcheck -S warning on 2 changed \.sh file\(s\)/);
  });

  it("fails on #405's empty array value (SC2192)", () => {
    const r = run(fixture({ main: { 'server/scripts/local-env.sh': CLEAN }, branch: { 'server/scripts/local-env.sh': WARN_2192 } }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /SC2192/);
  });

  it('passes info-level notes, like release-tools (-S warning)', () => {
    const r = run(fixture({ branch: { 'scripts/a.sh': INFO_ONLY } }));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /shellcheck: ok \(1 file\(s\)\)/);
  });

  it("checks only what the branch changed: a warning already on main doesn't fail an unrelated branch", () => {
    const r = run(fixture({ main: { 'scripts/old.sh': WARN_CD }, branch: { 'scripts/new.sh': CLEAN } }));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /shellcheck: ok \(1 file\(s\)\)/);
  });

  it('skips a branch that changes no .sh files, and one that only deletes them', () => {
    let r = run(fixture({ branch: { 'docs/x.md': 'x\n' } }));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /shellcheck: skipped \(no \.sh files changed\)/);
    r = run(fixture({ main: { 'scripts/gone.sh': WARN_CD }, remove: ['scripts/gone.sh'] }));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /shellcheck: skipped \(no \.sh files changed\)/);
  });

  it('checks a file whose path has spaces', () => {
    const r = run(fixture({ branch: { 'tools/my dir/b c.sh': WARN_CD } }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /my dir\/b c\.sh/);
  });

  it("without shellcheck, passes with a clear note instead of failing (CI's release-tools still checks)", () => {
    const r = run(fixture({ branch: { 'scripts/a.sh': WARN_CD } }), { SHELLCHECK: join(base, 'no-such-shellcheck') });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /shellcheck isn't installed, so 1 changed \.sh file\(s\) went unchecked here; release-tools checks them in CI/);
    assert.match(r.out, /ready-for-qa: PASS .*shellcheck: NOT RUN, not installed \(1 \.sh file\(s\) changed\)/);
  });
});

describe('ready-for-qa changed-file list (git diff -z)', () => {
  it('shellchecks a non-ASCII file name, which git would otherwise quote and the step would skip', () => {
    const r = run(fixture({ branch: { 'tools/café.sh': WARN_CD } }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /tools\/café\.sh/);
    assert.match(r.out, /SC2164/);
    const ok = run(fixture({ branch: { 'tools/naïve.sh': CLEAN } }));
    assert.equal(ok.status, 0, ok.out);
    assert.match(ok.out, /shellcheck: ok \(1 file\(s\)\)/);
  });

  it('handles names git quotes even with core.quotePath off (a double quote, a backslash)', () => {
    const r = run(fixture({ branch: { 'tools/we"ird.sh': WARN_CD, 'tools/back\\slash.sh': CLEAN } }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /we"ird\.sh/);
    assert.match(r.out, /shellcheck -S warning on 2 changed \.sh file\(s\)/);
  });

  it('sends a non-ASCII app file to the app step too (it reaches the node_modules check)', () => {
    const r = run(fixture({ branch: { 'app/src/é.ts': 'export const x = 1;\n' } }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /app\/node_modules missing/);
  });

  it('fails closed when git diff fails, instead of checking nothing and passing', () => {
    const work = fixture({ branch: { 'tools/a.sh': WARN_CD } });
    const bin = mkdtempSync(join(base, 'gitwrap-'));
    const realGit = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\nif [ "$1" = diff ] && [ "$2" = -z ]; then exit 3; fi\nexec ${JSON.stringify(realGit)} "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const r = run(work, { PATH: `${bin}:${fakeBin}:${process.env.PATH}` });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ready-for-qa: FAIL .*git diff against origin\/main failed/);
  });
});

/** app/drizzle files for these tags, consistent the way drizzle-kit writes them. */
function drizzle(tags) {
  const files = {};
  for (const t of tags) {
    files[`app/drizzle/${t}.sql`] = 'SELECT 1;\n';
    files[`app/drizzle/meta/${t.slice(0, 4)}_snapshot.json`] = '{}\n';
  }
  files['app/drizzle/meta/_journal.json'] = JSON.stringify({ version: '7', dialect: 'sqlite', entries: tags.map((tag, idx) => ({ idx, version: '6', when: idx, tag, breakpoints: true })) });
  files['app/drizzle/migrations.js'] = `${tags.map((t) => `import m${t.slice(0, 4)} from './${t}.sql';`).join('\n')}\nexport default {\n  migrations: {\n    ${tags.map((t) => `m${t.slice(0, 4)}`).join(',\n')}\n  }\n}\n`;
  return files;
}

describe('ready-for-qa migration-number step', () => {
  it('fails fast with "renumber to" when the branch reuses a number main has', () => {
    const r = run(fixture({ main: drizzle(['0000_a', '0001_plates']), branch: drizzle(['0000_a', '0001_plates', '0001_recipes']) }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0001_recipes\.sql: main already has 0001 \(0001_plates\): renumber to 0002/);
    assert.match(r.out, /ready-for-qa: FAIL .*migration numbers: renumber to 0002/);
    assert.doesNotMatch(r.out, /app\/node_modules missing/);
  });

  it("passes the next number (then reaches the app step, which needs node_modules)", () => {
    const r = run(fixture({ main: drizzle(['0000_a', '0001_b']), branch: drizzle(['0000_a', '0001_b', '0002_c']) }));
    assert.match(r.out, /migrations: ok, 1 new after 0001 \(0002_c\)/);
    assert.match(r.out, /app\/node_modules missing/);
  });

  it('skips a branch that leaves app/drizzle alone, even if main has migrations', () => {
    const r = run(fixture({ main: drizzle(['0000_a']), branch: { 'docs/x.md': 'x\n' } }));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /migrations: skipped \(unchanged\)/);
  });
});


describe('ready-for-qa server Jest env', () => {
  it("runs the server's Jest with ENV_PATH=/dev/null, so a device run's server/.env isn't loaded (#769)", () => {
    const work = fixture({ branch: { 'server/src/a.ts': 'export const a = 1;\n' } });
    // Untracked, as in a real worktree: deps, and a .env from a device run with the rate limit on
    mkdirSync(join(work, 'server/node_modules'));
    const dotenv = 'AUTH_RATE_LIMIT_ENABLED=true\n';
    writeFileSync(join(work, 'server/.env'), dotenv);
    const bin = mkdtempSync(join(base, 'npmwrap-'));
    const log = join(bin, 'calls.log');
    // npm: typecheck and lint pass; `npm test` records ENV_PATH and what that file holds
    writeFileSync(
      join(bin, 'npm'),
      `#!/usr/bin/env bash\nif [ "$1" = test ]; then printf 'test ENV_PATH=%s size=%s\\n' "\${ENV_PATH-unset}" "$(wc -c < "\${ENV_PATH:-/nonexistent}" 2>/dev/null || echo none)" >> ${JSON.stringify(log)}; fi\nexit 0\n`
    );
    // npx jest --listTests: one suite, so the full-suite path runs
    writeFileSync(join(bin, 'npx'), `#!/usr/bin/env bash\necho ${JSON.stringify(join(work, 'server/tests/a.test.ts'))}\n`);
    chmodSync(join(bin, 'npm'), 0o755);
    chmodSync(join(bin, 'npx'), 0o755);
    const lockDir = mkdtempSync(join(base, 'locks-'));
    const r = run(work, { PATH: `${bin}:${fakeBin}:${process.env.PATH}`, READY_FOR_QA_LOCK_DIR: lockDir, ENV_PATH: join(work, 'server/.env') });
    assert.match(r.out, /server: ok \(full suite: 1 suites\)/, r.out);
    // Even with ENV_PATH set by the caller to the .env, the run gets the empty one
    assert.equal(readFileSync(log, 'utf8'), 'test ENV_PATH=/dev/null size=0\n');
    assert.equal(readFileSync(join(work, 'server/.env'), 'utf8'), dotenv);
  });
});
