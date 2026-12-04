// Run with: node --test scripts/pm-automerge.test.mjs
// Runs scripts/pm-automerge.sh against fake `gh` and `git` on PATH; nothing touches GitHub.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./pm-automerge.sh', import.meta.url));
const HEAD = 'a439c0ca6bf16ea589e34f986a3de3b0e7b4fdc1';

let dir;

// Fake gh: answers the calls pm-automerge.sh makes from FAKE_* env vars, and logs every call.
const FAKE_GH = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
case "$*" in
  "api --paginate repos/"*"/files?per_page=100 --jq .[] | .filename, (.previous_filename // empty)") printf '%b' "$FAKE_PATHS" ;;
  "api --paginate repos/"*"/files?per_page=100 --jq .[].filename") printf '%b' "$FAKE_NAMES" ;;
  "api repos/"*" --jq .changed_files") echo "$FAKE_TOTAL" ;;
  *"--json headRefName"*) echo "\${FAKE_BRANCH:-feature}" ;;
  *"--json baseRefName"*) echo "\${FAKE_BASE:-main}" ;;
  *"--json title"*) echo "\${FAKE_TITLE:-docs: a title}" ;;
  *"--json headRefOid"*)
    # FAKE_HEADS: space-separated heads returned by successive calls (the last one repeats)
    n=$(( $(cat "$FAKE_LOG.heads" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.heads"
    read -r -a heads <<< "\${FAKE_HEADS:-${HEAD}}"
    i=$(( n <= \${#heads[@]} ? n - 1 : \${#heads[@]} - 1 )); echo "\${heads[$i]}" ;;
  "pr merge "*) echo merged >> "$FAKE_LOG.merge" ;;
  *) echo "fake gh: unexpected: $*" >&2; exit 99 ;;
esac
`;

// Fake git: fetch is a no-op, merge-base prints BASE, diff --name-only prints the branch's or main's files.
const FAKE_GIT = `#!/usr/bin/env bash
printf 'git %s\\n' "$*" >> "$FAKE_LOG"
case "$1" in
  fetch) exit 0 ;;
  merge-base) echo BASE ;;
  diff) if [ "$4" = origin/main ]; then printf '%b' "$FAKE_MAIN_CHANGED"; else printf '%b' "$FAKE_BRANCH_CHANGED"; fi ;;
  *) echo "fake git: unexpected: $*" >&2; exit 99 ;;
esac
`;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pm-automerge-test-'));
  for (const [name, body] of [['gh', FAKE_GH], ['git', FAKE_GIT]]) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the script with a fake PR; returns { status, stderr, calls, merged }. */
function run({ files = ['docs/a.md'], previous = [], total, branchChanged = files, mainChanged = [], pr = '42', heads, branch, title, base, env = {} } = {}) {
  const log = join(dir, `log-${Math.random().toString(36).slice(2)}`);
  const lines = (a) => a.map((x) => `${x}\\n`).join('');
  const r = spawnSync('bash', [SCRIPT, pr], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:/usr/bin:/bin`,
      FAKE_LOG: log,
      FAKE_PATHS: lines([...files, ...previous]),
      FAKE_NAMES: lines(files),
      FAKE_TOTAL: String(total ?? files.length),
      FAKE_BRANCH_CHANGED: lines(branchChanged),
      FAKE_MAIN_CHANGED: lines(mainChanged),
      ...(heads ? { FAKE_HEADS: heads.join(' ') } : {}),
      ...(branch !== undefined ? { FAKE_BRANCH: branch } : {}),
      ...(title !== undefined ? { FAKE_TITLE: title } : {}),
      ...(base !== undefined ? { FAKE_BASE: base } : {}),
      ...env,
    },
  });
  return {
    status: r.status,
    stderr: r.stderr,
    calls: existsSync(log) ? readFileSync(log, 'utf8') : '',
    merged: existsSync(`${log}.merge`),
  };
}

describe('pm-automerge.sh', () => {
  it('turns on auto-merge, squash, pinned to the head', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.merged);
    assert.match(r.calls, new RegExp(`pr merge 42 --repo derrickmehaffy/nokaru --auto --squash --match-head-commit ${HEAD} --subject docs: a title \\(#42\\)`));
  });

  it('refuses a PR that touches .github/ (exit 2), and never merges it', () => {
    for (const files of [['.github/workflows/x.yml'], ['docs/a.md', '.github/scripts/qa-gate.mjs']]) {
      const r = run({ files });
      assert.equal(r.status, 2);
      assert.match(r.stderr, /touches \.github\//);
      assert.ok(!r.merged);
    }
  });

  it('refuses a rename out of .github/ (the old path counts)', () => {
    const r = run({ files: ['docs/moved.yml'], previous: ['.github/workflows/x.yml'] });
    assert.equal(r.status, 2);
    assert.ok(!r.merged);
  });

  it('refuses when the file list is shorter than changed_files (exit 2)', () => {
    const r = run({ files: ['docs/a.md'], total: 3001 });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /could be listed/);
    assert.ok(!r.merged);
  });

  it('a .github-like path elsewhere is fine', () => {
    assert.equal(run({ files: ['app/.github-notes.md', 'x/.github/y'] }).status, 0);
  });

  it('refuses a PR whose files overlap main since its base (exit 3), listing them', () => {
    const r = run({ files: ['app/a.ts', 'docs/b.md'], mainChanged: ['docs/b.md', 'server/c.ts'] });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /overlaps files changed on main/);
    assert.match(r.stderr, /docs\/b\.md/);
    assert.ok(!r.merged);
  });

  it('FORCE_OVERLAP=1 lets an overlapping PR through', () => {
    const r = run({ files: ['docs/b.md'], mainChanged: ['docs/b.md'], env: { FORCE_OVERLAP: '1' } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.merged);
  });

  it('.github/ is refused even with FORCE_OVERLAP=1', () => {
    const r = run({ files: ['.github/x.yml'], env: { FORCE_OVERLAP: '1' } });
    assert.equal(r.status, 2);
    assert.ok(!r.merged);
  });

  it('refuses a PR "number" that is not digits, before calling gh', () => {
    const r = run({ pr: '42; rm -rf /' });
    assert.equal(r.status, 64);
    assert.equal(r.calls, '');
  });

  it('refuses a head that moves while it is being checked (exit 4), and never merges', () => {
    const NEW = 'b'.repeat(40);
    const r = run({ heads: [HEAD, NEW] });
    assert.equal(r.status, 4);
    assert.match(r.stderr, new RegExp(`moved from ${HEAD} to ${NEW}`));
    assert.ok(!r.merged);
  });

  it('reads the head before the file list, and merges with that first read', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    const calls = r.calls.split('\n');
    const firstHead = calls.findIndex((l) => l.includes('--json headRefOid'));
    const firstFiles = calls.findIndex((l) => l.includes('/files?per_page=100'));
    assert.ok(firstHead >= 0 && firstHead < firstFiles, 'head read before files');
    assert.match(r.calls, new RegExp(`--match-head-commit ${HEAD}`));
  });

  it('fails closed when changed_files is not a plain count (exit 2)', () => {
    for (const total of ['null', '', 'abc']) {
      const r = run({ total });
      assert.equal(r.status, 2, `changed_files=${JSON.stringify(total)}`);
      assert.ok(!r.merged);
    }
  });

  it('the overlap check fetches and diffs the head sha that was read, not the branch', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.calls, new RegExp(`git fetch -q origin main ${HEAD}`));
    assert.match(r.calls, new RegExp(`git diff --name-only BASE ${HEAD}`));
    assert.doesNotMatch(r.calls, /origin\/feature/);
  });

  it('refuses a release PR by branch or by title (exit 5), pointing at --merge, before any file check', () => {
    for (const [branch, title] of [['release/v1.3.0', 'release: v1.3.0'], ['release/v1.3.0', 'docs: x'], ['feature', 'release: v1.3.0']]) {
      const r = run({ branch, title });
      assert.equal(r.status, 5, `${branch} / ${title}`);
      assert.match(r.stderr, /release PR/);
      assert.match(r.stderr, /gh pr merge 42 --repo derrickmehaffy\/nokaru --merge/);
      assert.ok(!r.merged);
      assert.doesNotMatch(r.calls, /\/files\?per_page/, 'refused before listing files');
    }
  });

  it('a branch or title that only contains "release" is not a release PR', () => {
    for (const [branch, title] of [['fix/release-notes', 'fix(release): notes'], ['feature', 'docs: release checklist'], ['releases/x', 'chore: x']]) {
      assert.equal(run({ branch, title }).status, 0, `${branch} / ${title}`);
    }
  });

  it('refuses any PR into production (exit 6), pointing at --merge, before any other check', () => {
    for (const [branch, title] of [['promote/abc1234', 'chore(release): promote abc1234 to production'], ['rollback/abc1234', 'revert: x'], ['feature', 'docs: x']]) {
      const r = run({ base: 'production', branch, title });
      assert.equal(r.status, 6, `${branch} / ${title}`);
      assert.match(r.stderr, /into production/);
      assert.match(r.stderr, /gh pr merge 42 --repo derrickmehaffy\/nokaru --merge/);
      assert.ok(!r.merged);
      assert.doesNotMatch(r.calls, /\/files\?per_page/, 'refused before listing files');
    }
  });

  it('PRs into other bases keep working as before (main, a release branch)', () => {
    assert.equal(run({ base: 'main' }).status, 0);
    assert.equal(run({ base: 'release/v1.8.0', branch: 'fix/cherry-pick' }).status, 0);
  });

  it('NOKARU_REPO overrides the repository', () => {
    const r = run({ env: { NOKARU_REPO: 'nokaru-app/nokaru' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.calls, /--repo nokaru-app\/nokaru --auto/);
  });
});

// Sanity: the script is valid bash
execFileSync('bash', ['-n', SCRIPT]);
