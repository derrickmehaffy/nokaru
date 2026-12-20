// Run with: node --test scripts/promote-merge.test.mjs
// A real clone of a throwaway bare "origin" (main, production, refs/pull/N/head); the GitHub API
// is faked, and so is `gh` for the end-to-end runs.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { check, gitTools, Refused, WORKFLOW, DISPATCH_WAIT_MS, POLL_MS } from './promote-merge.mjs';

// The real production check, from this checkout (.github/scripts), for the end-to-end judge tests
const REAL = Object.fromEntries(['promotion.mjs', 'qa-gate.mjs'].map((f) =>
  [f, readFileSync(fileURLToPath(new URL(`../.github/scripts/${f}`, import.meta.url)), 'utf8')]));
// A stand-in production check: its verdict comes from PM_STUB (JSON), and it records that it ran
const STUB = {
  'qa-gate.mjs': 'export const evaluate = () => ({});\n',
  'promotion.mjs': `import { appendFileSync } from 'node:fs';
const cfg = () => JSON.parse(process.env.PM_STUB ?? '{}');
export const gitTools = (cwd) => ({ cwd });
export function judge({ git, api, repo, pr }) {
  const c = cfg();
  if (c.log) appendFileSync(c.log, JSON.stringify({ cwd: git.cwd, repo, pr }) + '\\n');
  const pull = api(\`repos/\${repo}/pulls/\${pr}\`);
  if (c.headSha) pull.head.sha = c.headSha;
  return { pull, prodHeadApi: 'p', state: c.state ?? 'success', description: c.description ?? 'stub' };
}
export const confirm = ({ out }) => ({ state: cfg().confirm ?? out.state, description: out.description });
`,
};
const scripts = (files) => Object.fromEntries(Object.entries(files).map(([f, b]) => [`.github/scripts/${f}`, b]));
const stub = (cfg) => { process.env.PM_STUB = JSON.stringify(cfg); };

const SH = fileURLToPath(new URL('./promote-merge.sh', import.meta.url));
const REPO = 'owner/nokaru';
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };

function setup() {
  const origin = tmp('pm-origin-');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const work = tmp('pm-work-');
  const g = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8' }).trim();
  execFileSync('git', ['clone', '-q', origin, work]);
  g('config', 'user.email', 'ci@example.invalid');
  g('config', 'user.name', 'CI test');
  g('config', 'commit.gpgsign', 'false');
  const commit = (msg, files) => {
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      writeFileSync(join(work, f), body);
    }
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const tree = (sha) => g('rev-parse', `${sha}^{tree}`);
  const commitTree = (t, parents) => g('commit-tree', t, ...parents.flatMap((p) => ['-p', p]), '-m', 'x');
  const rm = (f) => g('rm', '-q', f);
  const push = (...refspecs) => g('push', '-q', 'origin', ...refspecs);
  return { origin, work, g, commit, tree, commitTree, push, rm };
}

describe('promote-merge check', () => {
  let t, c0, c1, c2, routes, pull, status, run;
  const api = (path) => {
    if (!routes.has(path)) throw new Error(`unexpected API call ${path}`);
    return structuredClone(routes.get(path));
  };
  let log;
  const serve = () => {
    routes = new Map([
      [`repos/${REPO}/pulls/9`, pull],
      [`repos/${REPO}/commits/${pull.head.sha}/status`, { statuses: [status] }],
      [`repos/${REPO}/actions/runs/555`, run],
    ]);
  };
  const go = () => { serve(); return check({ api, git: gitTools(t.work), repo: REPO, pr: '9' }); };
  const refused = (re) => assert.rejects(go, (e) => e instanceof Refused && re.test(e.message));
  const judged = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);

  beforeEach(() => {
    t = setup();
    log = join(t.work, '..', `${t.work.split('/').pop()}-judge.log`);
    stub({ log });
    c0 = t.commit('init', { 'a.txt': 'a0\n', ...scripts(STUB) });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    c1 = t.commit('feat: one (#1)', { 'a.txt': 'a1\n' });
    c2 = t.commit('feat: two (#2)', { 'b.txt': 'b1\n' });
    t.push('HEAD:refs/heads/main', `${c2}:refs/pull/9/head`);
    pull = { state: 'open', base: { ref: 'production' }, head: { ref: `promote/${c2.slice(0, 7)}`, sha: c2, repo: { full_name: REPO } } };
    status = { context: 'promotion', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/555` };
    run = {
      path: WORKFLOW, event: 'pull_request_target', head_branch: 'production', head_sha: c0, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    };
  });

  it('passes a genuine status when production\'s own check says success, and returns the head to pin', async () => {
    assert.equal(await go(), c2);
    assert.deepEqual(judged(), [{ cwd: t.work, repo: REPO, pr: '9' }]);
  });

  // QA 3 and Security on #602 at 4dd51694: a forged status can cite any genuine run
  it('refuses a genuine run cited by a status when production\'s check fails the head', async () => {
    stub({ log, state: 'failure', description: 'A main commit in this promotion has no merged PR into main' });
    await refused(/production's promotion check says failure for #9: A main commit in this promotion has no merged PR into main/);
  });

  it('refuses a pending judgement (test merge not ready) and one confirm() downgrades', async () => {
    stub({ state: 'pending', description: 'GitHub is still computing the test merge: re-evaluating' });
    await refused(/says pending/);
    stub({ confirm: 'pending' });
    await refused(/says pending/);
  });

  it('refuses when the judged head is not the head it read', async () => {
    stub({ headSha: c1 });
    await refused(/moved while checking/);
  });

  it('runs production\'s copy of the check, not the working tree\'s', async () => {
    t.commit('a local edit that always passes', { '.github/scripts/promotion.mjs': STUB['promotion.mjs'].replace("state: c.state ?? 'success'", "state: 'success'") });
    stub({ state: 'failure', description: 'from production' });
    await refused(/from production/);
  });

  for (const f of ['promotion.mjs', 'qa-gate.mjs']) {
    it(`refuses when production has no ${f}`, async () => {
      t.rm(`.github/scripts/${f}`);
      const p = t.commit(`drop ${f}`, {});
      t.push(`+${p}:refs/heads/production`);
      run.head_sha = p;
      await refused(new RegExp(`production has no \\.github/scripts/${f.replace('.', '\\.')}`));
    });
  }

  it('refuses when production\'s promotion.mjs lacks judge()', async () => {
    const p = t.commit('no judge', { '.github/scripts/promotion.mjs': 'export const gitTools = () => ({});\nexport const confirm = () => ({});\n' });
    t.push(`+${p}:refs/heads/production`);
    run.head_sha = p;
    await refused(/has no judge\(\)/);
  });

  for (const event of ['push', 'workflow_dispatch']) {
    it(`accepts a ${event} run of production's promotion.yml`, async () => {
      run.event = event;
      assert.equal(await go(), c2);
    });
  }

  it('accepts a run of an earlier production commit (production only grows by promotions)', async () => {
    const p1 = t.commitTree(t.tree(c1), [c0, c1]);
    t.push(`${p1}:refs/heads/production`);
    pull.head.sha = c2;
    assert.equal(await go(), c2);
  });

  for (const [what, change, re] of [
    ['the status is pending', () => { status.state = 'pending'; }, /^pending: wait for the PR's promotion run \(the promotion status on [0-9a-f]{7} is pending\), then run this again$/],
    ['the status is missing', () => { status.context = 'qa-gate'; }, /^pending: wait for the PR's promotion run \(the promotion status on [0-9a-f]{7} is missing\), then run this again$/],
    ['the status is error', () => { status.state = 'error'; }, /is error, not success/],
    ['the status links another host', () => { status.target_url = `https://evil.example/${REPO}/actions/runs/555`; }, /does not link a workflow run/],
    ['the status link has more after the run id', () => { status.target_url += '/../../../x'; }, /does not link a workflow run/],
    ['the status links another repo\'s run', () => { status.target_url = 'https://github.com/someone/fork/actions/runs/555'; }, /does not link a workflow run/],
    ['the run is in another repository', () => { run.repository.full_name = 'someone/fork'; }, /not in this repository/],
    ['the run came from a fork', () => { run.head_repository.full_name = 'someone/fork'; }, /came from a fork/],
    ['the run is a copy of the workflow under another name', () => { run.path = '.github/workflows/promotion-copy.yml'; }, /promotion-copy\.yml, not/],
    ['the run is a promotion.yml copy run on push from another branch', () => { run.event = 'push'; run.head_branch = 'sneaky'; }, /used sneaky's workflow, not production's/],
    ['the run is a pull_request run (the PR\'s own workflow)', () => { run.event = 'pull_request'; }, /was a pull_request event/],
    ['the run failed', () => { run.conclusion = 'failure'; }, /conclusion is failure/],
    ['the run says production, but its commit is not on production', () => { run.head_sha = c1; }, /workflow commit is not on production/],
    ['the run\'s commit is unknown', () => { run.head_sha = 'f'.repeat(40); }, /workflow commit is not on production/],
    ['the PR is into main', () => { pull.base.ref = 'main'; }, /is not into production/],
    ['the PR is closed', () => { pull.state = 'closed'; }, /is not open/],
    ['the PR comes from a fork', () => { pull.head.repo.full_name = 'someone/fork'; }, /comes from a fork/],
  ]) {
    it(`refuses when ${what}`, async () => {
      change();
      await refused(re);
      assert.deepEqual(judged(), [], 'never got as far as judging');
    });
  }

  it('refuses a non-digit PR number without any API call', async () => {
    await assert.rejects(() => check({ api: () => { throw new Error('no call'); }, git: gitTools(t.work), repo: REPO, pr: '9; rm -rf /' }), Refused);
  });

});

// Production's real promotion.mjs and qa-gate.mjs, judging through a faked API: the attack QA 3 found
describe('promote-merge with production\'s real promotion check', () => {
  const OWNER = { id: 8593673, type: 'User', login: 'owner' };
  let t, c0, c1, c2, routes, merge;
  const api = (path, opts) => {
    if (!routes.has(path)) throw new Error(`unexpected API call ${path}`);
    const v = structuredClone(routes.get(path));
    return opts?.all ? [v].flat() : v;
  };
  const go = () => check({ api, git: gitTools(t.work), repo: REPO, pr: '9' });
  /** A merged, stamped PR into main for main commit `sha` (number n, head h). */
  const stamped = (sha, n, h) => {
    routes.set(`repos/${REPO}/commits/${sha}/pulls`, [{ number: n, merged_at: '2026-12-01T00:00:00Z', base: { ref: 'main' }, merge_commit_sha: sha, head: { sha: h } }]);
    routes.set(`repos/${REPO}/commits/${h}/status`, { statuses: [{ context: 'qa-gate', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/777` }] });
    routes.set(`repos/${REPO}/issues/${n}/comments?per_page=100`, [
      { id: 1, body: `QA: APPROVED ${h}`, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', user: OWNER },
      { id: 2, body: `SECURITY: GO ${h}`, created_at: '2026-12-01T00:01:00Z', updated_at: '2026-12-01T00:01:00Z', user: OWNER },
    ]);
  };

  beforeEach(() => {
    t = setup();
    c0 = t.commit('init', { 'a.txt': 'a0\n', ...scripts(REAL) });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    c1 = t.commit('feat: one (#1)', { 'a.txt': 'a1\n' });
    c2 = t.commit('feat: two (#2)', { 'b.txt': 'b1\n' });
    t.push('HEAD:refs/heads/main', `${c2}:refs/pull/9/head`);
    merge = t.commitTree(t.tree(c2), [c0, c2]); // GitHub's test merge
    // The status cites a genuine, successful push run of production's promotion.yml
    routes = new Map([
      [`repos/${REPO}/pulls/9`, { number: 9, state: 'open', base: { ref: 'production' }, mergeable: true, merge_commit_sha: merge,
        head: { ref: `promote/${c2.slice(0, 7)}`, sha: c2, repo: { full_name: REPO } } }],
      [`repos/${REPO}/commits/${c2}/status`, { statuses: [{ context: 'promotion', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/555` }] }],
      [`repos/${REPO}/actions/runs/555`, { path: WORKFLOW, event: 'push', head_branch: 'production', head_sha: c0, conclusion: 'success',
        repository: { full_name: REPO }, head_repository: { full_name: REPO } }],
      [`repos/${REPO}/git/ref/heads/production`, { object: { sha: c0 } }],
      [`repos/${REPO}/git/commits/${merge}`, { sha: merge, tree: { sha: t.tree(c2) }, parents: [{ sha: c0 }, { sha: c2 }] }],
      [`repos/${REPO}/actions/runs/777`, { repository: { full_name: REPO }, path: '.github/workflows/qa-gate.yml' }],
    ]);
  });

  it('merges a promotion whose every main commit is stamped', async () => {
    stamped(c1, 1, 'a'.repeat(40));
    stamped(c2, 2, 'b'.repeat(40));
    assert.equal(await go(), c2);
  });

  it('refuses a forged status citing a genuine run when a commit has no stamped PR (condition b)', async () => {
    stamped(c1, 1, 'a'.repeat(40));
    routes.set(`repos/${REPO}/commits/${c2}/pulls`, []);
    await assert.rejects(go, (e) => e instanceof Refused && /says failure for #9: A main commit in this promotion has no merged PR into main/.test(e.message));
  });

  it('refuses a forged status citing a genuine run when verdicts name another head (condition b)', async () => {
    stamped(c1, 1, 'a'.repeat(40));
    stamped(c2, 2, 'b'.repeat(40));
    routes.get(`repos/${REPO}/issues/2/comments?per_page=100`)[1].body = `SECURITY: GO ${'c'.repeat(40)}`;
    await assert.rejects(go, (e) => e instanceof Refused && /lacks QA and security verdicts/.test(e.message));
  });

  it('refuses a forged status citing a genuine run when the test merge would not leave production equal to the head (condition d)', async () => {
    stamped(c1, 1, 'a'.repeat(40));
    stamped(c2, 2, 'b'.repeat(40));
    routes.get(`repos/${REPO}/git/commits/${merge}`).tree.sha = t.tree(c1);
    await assert.rejects(go, (e) => e instanceof Refused && /Merging would not leave production equal to the head/.test(e.message));
  });
});

describe('promote-merge.sh end to end (fake gh)', () => {
  // Fake gh: every call's arguments go to calls.log, one per line, tab-separated. `api <path>` prints
  // $FAKE_API/<path with / ? = & as _>.json; `api -X POST <path> …` prints $FAKE_API/post.json;
  // `pr merge` is logged to merge.log
  const FAKE_GH = `#!/usr/bin/env bash
(IFS=$'\\t'; printf '%s\\n' "$*") >> "$FAKE_API/calls.log"
if [ "$1" = api ] && [ "$2" = -X ]; then cat "$FAKE_API/post.json" 2>/dev/null; exit 0; fi
if [ "$1" = api ]; then f="$FAKE_API/$(printf '%s' "$2" | tr '/?=&' '____').json"; [ -f "$f" ] && cat "$f" && exit 0; echo "fake gh: no $2" >&2; exit 1; fi
printf '%s\\n' "$@" > "$FAKE_API/merge.log"
`;
  const calls = () => readFileSync(join(fake, 'calls.log'), 'utf8').trim().split('\n').map((l) => l.split('\t'));
  let t, c0, c2, fake, bin;
  const put = (path, body) => writeFileSync(join(fake, `${path.replace(/[/?=&]/g, '_')}.json`), JSON.stringify(body));
  const runSh = (args, env = {}) => spawnSync('bash', [SH, ...args], {
    cwd: t.work, encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, FAKE_API: fake, NOKARU_REPO: REPO, PM_STUB: '{}', ...env },
  });

  beforeEach(() => {
    t = setup();
    c0 = t.commit('init', { 'a.txt': 'a0\n', ...scripts(STUB) });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    c2 = t.commit('feat: two (#2)', { 'a.txt': 'a2\n' });
    t.push('HEAD:refs/heads/main', `${c2}:refs/pull/9/head`);
    fake = tmp('pm-fake-');
    bin = tmp('pm-bin-');
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);
    put(`repos/${REPO}/pulls/9`, { state: 'open', base: { ref: 'production' }, head: { ref: 'promote/x', sha: c2, repo: { full_name: REPO } } });
    put(`repos/${REPO}/commits/${c2}/status`, { statuses: [{ context: 'promotion', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/555` }] });
    put(`repos/${REPO}/actions/runs/555`, {
      path: WORKFLOW, event: 'pull_request_target', head_branch: 'production', head_sha: c0, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    });
  });

  it('merges with a merge commit pinned to the checked head', () => {
    const r = runSh(['9']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readFileSync(join(fake, 'merge.log'), 'utf8').trim().split('\n'),
      ['pr', 'merge', '9', '--repo', REPO, '--merge', '--match-head-commit', c2]);
  });

  it('refuses with exit 2 and never merges', () => {
    put(`repos/${REPO}/commits/${c2}/status`, { statuses: [{ context: 'promotion', state: 'failure', target_url: `https://github.com/${REPO}/actions/runs/555` }] });
    const r = runSh(['9']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^REFUSED: the promotion status on .* is failure/);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });

  it('refuses with exit 2 when production\'s check fails the head, and never merges', () => {
    const r = runSh(['9'], { PM_STUB: JSON.stringify({ state: 'failure', description: 'nope' }) });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^REFUSED: production's promotion check says failure for #9: nope/);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });

  it('DRY_RUN=1 refuses a pull_request_target status without dispatching or merging', () => {
    put(`repos/${REPO}/actions/runs/555`, {
      path: WORKFLOW, event: 'pull_request_target', head_branch: 'promote/x', head_sha: c2, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    });
    const r = runSh(['9'], { DRY_RUN: '1' });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^REFUSED: the promotion status came from a pull_request_target run/);
    assert.equal(existsSync(join(fake, 'merge.log')), false, 'no dispatch and no merge');
  });

  it('dispatches production\'s promotion.yml with the right arguments, reads the job log, then merges', () => {
    // QA 3's #700 nit: main()'s own gh calls, not check() with fakes passed in
    put(`repos/${REPO}/actions/runs/555`, {
      path: WORKFLOW, event: 'pull_request_target', head_branch: 'promote/x', head_sha: c2, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    });
    writeFileSync(join(fake, 'post.json'), JSON.stringify({ workflow_run_id: 900 }));
    put('user', { login: 'owner' });
    put(`repos/${REPO}/actions/runs/900`, {
      id: 900, path: WORKFLOW, event: 'workflow_dispatch', head_branch: 'production', head_sha: c0,
      status: 'completed', conclusion: 'success', created_at: new Date().toISOString(), actor: { login: 'owner' },
      html_url: `https://github.com/${REPO}/actions/runs/900`, repository: { full_name: REPO }, head_repository: { full_name: REPO },
    });
    put(`repos/${REPO}/actions/runs/900/jobs`, { jobs: [{ id: 31, name: 'promotion-evaluate' }] });
    writeFileSync(join(fake, `${`repos/${REPO}/actions/jobs/31/logs`.replace(/[/?=&]/g, '_')}.json`),
      '2026-12-05T08:22:48.5597467Z ##[group]Run x\n2026-12-05T08:22:48.5629653Z   PR: 9\n');
    const r = runSh(['9']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /dispatching production's promotion\.yml for #9/);
    const c = calls();
    assert.deepEqual(c.filter((a) => a[1] === '-X'), [[
      'api', '-X', 'POST', `repos/${REPO}/actions/workflows/promotion.yml/dispatches`,
      '-f', 'ref=production', '-f', 'inputs[pr]=9', '-F', 'return_run_details=true',
    ]], 'exactly one dispatch, for production and this PR, asking for the run id');
    assert.deepEqual(c.filter((a) => a[1]?.endsWith('/logs')), [['api', `repos/${REPO}/actions/jobs/31/logs`]]);
    const at = (pred) => c.findIndex(pred);
    assert.ok(at((a) => a[1] === '-X') < at((a) => a[1]?.endsWith('/logs')), 'the log is read after the dispatch');
    assert.ok(at((a) => a[1]?.endsWith('/logs')) < at((a) => a[0] === 'pr'), 'and the merge comes last');
    assert.deepEqual(readFileSync(join(fake, 'merge.log'), 'utf8').trim().split('\n'),
      ['pr', 'merge', '9', '--repo', REPO, '--merge', '--match-head-commit', c2]);
  });

  it('a status not posted yet says to wait, without the ask-CI line, and never merges', () => {
    put(`repos/${REPO}/commits/${c2}/status`, { statuses: [] });
    const r = runSh(['9']);
    assert.equal(r.status, 2);
    assert.equal(r.stderr.trim(), `REFUSED: pending: wait for the PR's promotion run (the promotion status on ${c2.slice(0, 7)} is missing), then run this again.`);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });

  it('DRY_RUN=1 checks without merging', () => {
    const r = runSh(['9'], { DRY_RUN: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would merge #9/);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });
});

// Since the Actions policy (#695) lets pull_request_target run, GitHub reports such a run's
// head_branch and head_sha as the PR's, so nothing in it proves the YAML was production's. When the
// latest status comes from one, promote-merge dispatches production's promotion.yml for this PR
// itself and trusts only that run (Security's conditions on the #698 refusal).
describe('promote-merge dispatches production\'s check when the status came from pull_request_target', () => {
  let t, c0, c2, routes, pull, run, logs, dispatched, clock;
  const ACTOR = 'owner';
  const api = (path) => {
    if (!routes.has(path)) throw new Error(`unexpected API call ${path}`);
    return structuredClone(routes.get(path));
  };
  const DISPATCH_RUN = (over = {}) => ({
    id: 900, path: WORKFLOW, event: 'workflow_dispatch', head_branch: 'production', head_sha: c0,
    status: 'completed', conclusion: 'success', created_at: new Date(clock + 2000).toISOString(),
    actor: { login: ACTOR }, html_url: `https://github.com/${REPO}/actions/runs/900`,
    repository: { full_name: REPO }, head_repository: { full_name: REPO }, ...over,
  });
  const LOG = (pr) => `2026-12-05T08:22:48.5597467Z ##[group]Run if [ -n "$PR" ]; then\n2026-12-05T08:22:48.5629533Z   GH_TOKEN: ***\n2026-12-05T08:22:48.5629653Z   PR: ${pr}\n2026-12-05T08:22:48.5630000Z ##[endgroup]\n`;
  const deps = (over = {}) => ({
    dispatch: (pr) => { dispatched.push(pr); return { workflow_run_id: 900 }; },
    jobLog: (id) => logs.get(id),
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    ...over,
  });
  const go = (over) => check({ api, git: gitTools(t.work), repo: REPO, pr: '9', ...deps(over) });
  const refused = (re, over) => assert.rejects(() => go(over), (e) => e instanceof Refused && re.test(e.message));
  const runs = (list) => routes.set(`repos/${REPO}/actions/workflows/promotion.yml/runs?event=workflow_dispatch&branch=production&per_page=20`, { workflow_runs: list });

  beforeEach(() => {
    t = setup();
    stub({});
    clock = Date.parse('2026-12-05T09:00:00Z');
    dispatched = [];
    c0 = t.commit('init', { 'a.txt': 'a0\n', ...scripts(STUB) });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    c2 = t.commit('feat: two (#2)', { 'b.txt': 'b1\n' });
    t.push('HEAD:refs/heads/main', `${c2}:refs/pull/9/head`);
    pull = { state: 'open', base: { ref: 'production' }, head: { ref: `promote/${c2.slice(0, 7)}`, sha: c2, repo: { full_name: REPO } } };
    // What GitHub reports for a real pull_request_target run (#698's run 47502485515)
    run = {
      path: WORKFLOW, event: 'pull_request_target', head_branch: pull.head.ref, head_sha: c2, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    };
    routes = new Map([
      [`repos/${REPO}/pulls/9`, pull],
      [`repos/${REPO}/commits/${c2}/status`, { statuses: [{ context: 'promotion', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/555` }] }],
      [`repos/${REPO}/actions/runs/555`, run],
      [`repos/${REPO}/actions/runs/900`, DISPATCH_RUN()],
      [`repos/${REPO}/actions/runs/900/jobs`, { jobs: [{ id: 31, name: 'promotion-evaluate' }] }],
      ['user', { login: ACTOR }],
    ]);
    logs = new Map([[31, LOG(9)]]);
  });

  it('dispatches for this PR, trusts the dispatched run, and returns the head to pin', async () => {
    assert.equal(await go(), c2);
    assert.deepEqual(dispatched, ['9']);
  });

  it('refuses a pull_request_target status alone when it can\'t dispatch (DRY_RUN)', async () => {
    await refused(/came from a pull_request_target run.*can't show it ran production's promotion\.yml/, { dispatch: undefined });
    assert.deepEqual(dispatched, []);
  });

  it('waits for the dispatched run to finish', async () => {
    let polls = 0;
    const real = routes.get(`repos/${REPO}/actions/runs/900`);
    const api2 = (path) => {
      if (path === `repos/${REPO}/actions/runs/900` && polls++ < 3) return { ...real, status: 'in_progress', conclusion: null };
      return api(path);
    };
    assert.equal(await check({ api: api2, git: gitTools(t.work), repo: REPO, pr: '9', ...deps() }), c2);
    assert.equal(polls, 4);
  });

  it('gives up after 5 minutes with the run URL, and never merges', async () => {
    routes.set(`repos/${REPO}/actions/runs/900`, DISPATCH_RUN({ status: 'queued', conclusion: null }));
    const start = clock;
    await refused(/did not finish within 5 minutes: https:\/\/github\.com\/owner\/nokaru\/actions\/runs\/900/);
    // The cap itself: not before 5 minutes, and not more than one poll past them (QA 3's #700 nit)
    assert.ok(clock - start >= DISPATCH_WAIT_MS, `gave up after ${clock - start} ms`);
    assert.ok(clock - start <= DISPATCH_WAIT_MS + POLL_MS, `waited ${clock - start} ms`);
  });

  for (const [what, over, re] of [
    ['is for another PR', null, /was for PR 8, not #9/],
    ['ran on an older production head', { head_sha: 'e'.repeat(40) }, /ran on production at eeeeeee, not at its head/],
    ['ran from another branch', { head_branch: 'sneaky' }, /ran from sneaky, not production/],
    ['was not a dispatch', { event: 'push' }, /was a push event, not workflow_dispatch/],
    ['is another workflow', { path: '.github/workflows/promotion-copy.yml' }, /is \.github\/workflows\/promotion-copy\.yml, not/],
    ['failed', { conclusion: 'failure' }, /conclusion is failure/],
    ['is in another repository', { repository: { full_name: 'someone/fork' } }, /not in this repository/],
  ]) {
    it(`refuses when the dispatched run ${what}`, async () => {
      if (over) routes.set(`repos/${REPO}/actions/runs/900`, DISPATCH_RUN(over));
      else logs.set(31, LOG(8));
      await refused(re);
    });
  }

  it('refuses when the run\'s log names the PR twice or not at all', async () => {
    logs.set(31, LOG(9) + LOG(9));
    await refused(/can't read which PR the dispatched run judged/);
    logs.set(31, 'nothing here\n');
    await refused(/can't read which PR the dispatched run judged/);
  });

  it('refuses before dispatching when it can\'t tell the token\'s user', async () => {
    routes.set('user', {});
    await refused(/can't tell which user this token is/);
    assert.deepEqual(dispatched, []);
  });

  it('refuses a dispatched run started by another user', async () => {
    routes.set(`repos/${REPO}/actions/runs/900`, DISPATCH_RUN({ actor: { login: 'someone' } }));
    await refused(/was started by someone, not this token's user/);
  });

  it('refuses when the dispatched run has more than one job', async () => {
    routes.set(`repos/${REPO}/actions/runs/900/jobs`, { jobs: [{ id: 31, name: 'promotion-evaluate' }, { id: 32, name: 'x' }] });
    await refused(/expected one promotion-evaluate job/);
  });

  it('refuses when production moved while waiting', async () => {
    // Production moves on the remote only (as another session's merge would): the clone sees it
    // only through check()'s second fetch, after the dispatched run (QA 3's #700 nit)
    t.g('checkout', '-q', '--detach', c0);
    const p = t.commit('moved', { 'c.txt': 'c\n' });
    t.push(`${p}:refs/heads/elsewhere`);
    const moved = async (ms) => {
      clock += ms;
      execFileSync('git', ['--git-dir', t.origin, 'update-ref', 'refs/heads/production', p]);
    };
    routes.set(`repos/${REPO}/actions/runs/900`, DISPATCH_RUN({ status: 'queued', conclusion: null }));
    let n = 0;
    const api2 = (path) => (path === `repos/${REPO}/actions/runs/900` && n++ > 0 ? DISPATCH_RUN() : api(path));
    await assert.rejects(() => check({ api: api2, git: gitTools(t.work), repo: REPO, pr: '9', ...deps({ sleep: moved }) }),
      (e) => e instanceof Refused && /production moved while waiting/.test(e.message));
  });

  it('still re-judges with production\'s own check after a good dispatched run', async () => {
    stub({ state: 'failure', description: 'from production' });
    await refused(/production's promotion check says failure for #9: from production/);
  });

  describe('without a run id from the dispatch call', () => {
    const noId = { dispatch: (pr) => { dispatched.push(pr); return {}; } };

    it('finds the one matching run', async () => {
      runs([DISPATCH_RUN(), DISPATCH_RUN({ id: 1, created_at: new Date(clock - 3600_000).toISOString() })]);
      assert.equal(await go(noId), c2);
    });

    it('refuses two matching runs', async () => {
      runs([DISPATCH_RUN(), DISPATCH_RUN({ id: 901 })]);
      await refused(/2 dispatched promotion runs match/, noId);
    });

    for (const [what, over] of [
      ['another actor', () => ({ actor: { login: 'someone' } })],
      ['another production head', () => ({ head_sha: 'e'.repeat(40) })],
      ['another branch', () => ({ head_branch: 'sneaky' })],
      ['another workflow file', () => ({ path: '.github/workflows/promotion-copy.yml' })],
      ['a run from before the dispatch', () => ({ created_at: new Date(clock - 3600_000).toISOString() })],
    ]) {
      it(`ignores a run by ${what}, then gives up`, async () => {
        runs([DISPATCH_RUN(over())]);
        await refused(/did not finish within 5 minutes/, noId);
      });
    }
  });
});
