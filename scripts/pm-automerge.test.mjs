// Run with: node --test scripts/pm-automerge.test.mjs
// Runs scripts/pm-automerge.sh against fake `gh` and `git` on PATH; nothing touches GitHub.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./pm-automerge.sh', import.meta.url));
const HEAD = 'a439c0ca6bf16ea589e34f986a3de3b0e7b4fdc1';

let dir;

// Fake gh: answers the calls pm-automerge.sh makes from FAKE_* env vars, and logs every call.
// FAKE_HEADS: space-separated heads returned by successive head reads (the last one repeats).
// FAKE_STATES: successive answers to --wait's state query, "STATE:head:mergeState:failing" each.
const FAKE_GH = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
next() { # next <counter> <space-separated list>: the next item, the last one repeating
  local n; n=$(( $(cat "$FAKE_LOG.$1" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.$1"
  local -a xs; read -r -a xs <<< "$2"
  local i=$(( n <= \${#xs[@]} ? n - 1 : \${#xs[@]} - 1 )); echo "\${xs[$i]}"
}
case "$*" in
  "api --paginate repos/"*"/files?per_page=100 --jq "*) printf '%b' "$FAKE_LIST" ;;
  *"--json headRefOid,baseRefName,headRefName,title,changedFiles "*)
    next heads "\${FAKE_HEADS:-${HEAD}}"
    echo "\${FAKE_BASE:-main}"; echo "\${FAKE_BRANCH:-feature}"; echo "\${FAKE_TITLE:-docs: a title}"; echo "$FAKE_TOTAL" ;;
  *"--json headRefOid --jq .headRefOid") next heads "\${FAKE_HEADS:-${HEAD}}" ;;
  *"--json state,headRefOid,mergeStateStatus,statusCheckRollup "*)
    IFS=: read -r st h ms fl <<< "$(next states "\${FAKE_STATES:-MERGED:${HEAD}:CLEAN:}")"
    printf '%s\\n%s\\n%s\\n%s\\n' "$st" "$h" "$ms" "$fl" ;;
  "pr merge "*) echo merged >> "$FAKE_LOG.merge" ;;
  *) echo "fake gh: unexpected: $*" >&2; exit 99 ;;
esac
`;

// Fake date: +%s answers a clock that starts now and, with FAKE_DATE_STEP, jumps that many seconds
// per call; anything else goes to the real date
const FAKE_DATE = `#!/usr/bin/env bash
if [ "$1" = +%s ] && [ -n "\${FAKE_DATE_STEP:-}" ]; then
  n=$(( $(cat "$FAKE_LOG.date" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.date"
  echo $(( 1800000000 + n * FAKE_DATE_STEP ))
else
  exec /bin/date "$@"
fi
`;

// Fake sleep: records how long it was asked to wait, returns at once
const FAKE_SLEEP = `#!/usr/bin/env bash
printf 'sleep %s\\n' "$*" >> "$FAKE_LOG"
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
  for (const [name, body] of [['gh', FAKE_GH], ['git', FAKE_GIT], ['sleep', FAKE_SLEEP], ['date', FAKE_DATE]]) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the script with a fake PR; returns { status, stderr, calls, merged }. */
function run({ files = ['docs/a.md'], previous = [], total, branchChanged = files, mainChanged = [], pr = '42', args, heads, states, branch, title, base, env = {} } = {}) {
  const log = join(dir, `log-${Math.random().toString(36).slice(2)}`);
  const lines = (a) => a.map((x) => `${x}\\n`).join('');
  const r = spawnSync('bash', [SCRIPT, ...(args ?? [pr])], {
    encoding: 'utf8',
    // The fake sleep returns at once, so a broken wait loop would spin: stop it rather than hang
    timeout: 20_000,
    killSignal: 'SIGKILL',
    env: {
      // node for gh-safe.sh, which runs the merge; its lock and log go in a throwaway directory
      PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin`,
      GH_SAFE_DIR: join(dir, `gh-safe-${Math.random().toString(36).slice(2)}`),
      FAKE_LOG: log,
      FAKE_LIST: lines([...files.map((f) => `F ${f}`), ...previous.map((f) => `P ${f}`)]),
      FAKE_TOTAL: String(total ?? files.length),
      FAKE_BRANCH_CHANGED: lines(branchChanged),
      FAKE_MAIN_CHANGED: lines(mainChanged),
      ...(heads ? { FAKE_HEADS: heads.join(' ') } : {}),
      ...(states ? { FAKE_STATES: states.join(' ') } : {}),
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

  it('refuses any PR into production (exit 6), pointing at promote-merge.sh, before any other check', () => {
    for (const [branch, title] of [['promote/abc1234', 'chore(release): promote abc1234 to production'], ['rollback/abc1234', 'revert: x'], ['feature', 'docs: x']]) {
      const r = run({ base: 'production', branch, title });
      assert.equal(r.status, 6, `${branch} / ${title}`);
      assert.match(r.stderr, /into production/);
      assert.match(r.stderr, /scripts\/promote-merge\.sh 42 /);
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

describe('pm-automerge.sh and gh-safe', () => {
  it('merges through gh-safe\'s release lane (the write is logged there)', () => {
    const gs = join(dir, 'gh-safe-release-check');
    const r = run({ env: { GH_SAFE_DIR: gs } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.merged);
    assert.match(readFileSync(join(gs, 'gh-write.log'), 'utf8'), /^\d+ release\n$/);
  });

  it('reads the PR with one combined `gh pr view`, the files once, and the head again before merging', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    const gh = r.calls.split('\n').filter((l) => l && !l.startsWith('git ') && !l.startsWith('sleep '));
    assert.equal(gh.filter((l) => l.startsWith('pr view')).length, 2, gh.join('\n'));
    assert.equal(gh.filter((l) => l.startsWith('api ')).length, 1, gh.join('\n'));
  });

  it('refuses when the combined read is cut short or has no sha (exit 2)', () => {
    for (const heads of [['not-a-sha'], ['abc123']]) {
      const r = run({ heads });
      assert.equal(r.status, 2, String(heads));
      assert.match(r.stderr, /couldn't read the PR/);
      assert.ok(!r.merged);
    }
  });
});

describe('pm-automerge.sh combined read', () => {
  it('refuses a read with an extra line (a title that broke in two), so fields never shift (exit 2)', () => {
    const r = run({ title: 'docs: a\n1' });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /couldn't read the PR/);
    assert.ok(!r.merged);
  });
});

describe('pm-automerge.sh --wait', () => {
  const tick = (calls) => calls.split('\n').filter((l) => l.includes('--json state,headRefOid,mergeStateStatus,statusCheckRollup'));

  it('waits 120 s between ticks, one `gh pr view` a tick, until MERGED', () => {
    const r = run({ args: ['--wait', '42'], states: [`OPEN:${HEAD}:BLOCKED:`, `OPEN:${HEAD}:CLEAN:`, `MERGED:${HEAD}:CLEAN:`] });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.merged);
    assert.equal(tick(r.calls).length, 3);
    const lines = r.calls.split('\n');
    // Exactly one gh call between consecutive sleeps
    const sleeps = lines.map((l, i) => (l.startsWith('sleep ') ? i : -1)).filter((i) => i >= 0);
    assert.equal(sleeps.length, 3);
    for (const l of lines.filter((x) => x.startsWith('sleep '))) assert.equal(l, 'sleep 120');
    for (let k = 0; k < sleeps.length; k++) {
      const between = lines.slice(sleeps[k] + 1, sleeps[k + 1] ?? lines.length).filter((l) => l && !l.startsWith('sleep '));
      assert.equal(between.length, 1, between.join('\n'));
    }
  });

  it('PM_AUTOMERGE_POLL_S may slow it down, never speed it up', () => {
    const slow = run({ args: ['--wait', '42'], env: { PM_AUTOMERGE_POLL_S: '300' } });
    assert.equal(slow.status, 0, slow.stderr);
    assert.match(slow.calls, /^sleep 300$/m);
    for (const v of ['119', '20', '0', 'abc', '-120']) {
      const r = run({ args: ['--wait', '42'], env: { PM_AUTOMERGE_POLL_S: v } });
      assert.equal(r.status, 64, `POLL_S=${JSON.stringify(v)}`);
      assert.equal(r.calls, '', 'refused before any gh call');
    }
  });

  it('a PR closed without merging: exit 7', () => {
    const r = run({ args: ['--wait', '42'], states: [`CLOSED:${HEAD}:DIRTY:`] });
    assert.equal(r.status, 7);
    assert.match(r.stderr, /closed without merging/);
  });

  it('a head that moved while waiting: exit 4', () => {
    const r = run({ args: ['--wait', '42'], states: [`OPEN:${'c'.repeat(40)}:BLOCKED:`] });
    assert.equal(r.status, 4);
    assert.match(r.stderr, /auto-merge won't merge the new head/);
  });

  it('gives up after PM_AUTOMERGE_WAIT_MIN (exit 8), naming failing checks', () => {
    // The fake sleep returns at once, so the clock can't pass: a 0-minute window would be refused,
    // so this uses date's own clock with a fake date that jumps an hour per call
    const r = run({
      args: ['--wait', '42'],
      states: [`OPEN:${HEAD}:BLOCKED:server-checks`],
      env: { PM_AUTOMERGE_WAIT_MIN: '1', FAKE_DATE_STEP: '3600' },
    });
    assert.equal(r.status, 8, r.stderr);
    assert.match(r.stderr, /not merged after 1 min \(last: BLOCKED, failing: server-checks\)/);
  });

  it('without --wait it returns as soon as auto-merge is on', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(tick(r.calls).length, 0);
    assert.doesNotMatch(r.calls, /^sleep /m);
  });

  it('refuses a bad argument order', () => {
    assert.equal(run({ args: ['42', '--wait'] }).status, 0, 'extra args after the number are ignored, as before');
    assert.equal(run({ args: ['--wait'] }).status, 64);
    assert.equal(run({ args: ['--nope', '42'] }).status, 64);
  });
});

// Sanity: the script is valid bash
execFileSync('bash', ['-n', SCRIPT]);
