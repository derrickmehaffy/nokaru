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
import { check, gitTools, Refused, WORKFLOW } from './promote-merge.mjs';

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
  return { work, g, commit, tree, commitTree, push, rm };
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
    ['the status is pending', () => { status.state = 'pending'; }, /is pending, not success/],
    ['the status is missing', () => { status.context = 'qa-gate'; }, /is missing, not success/],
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
  // Fake gh: `api <path>` prints $FAKE_API/<path with / ? = & as _>.json; `pr merge` is logged
  const FAKE_GH = `#!/usr/bin/env bash
if [ "$1" = api ]; then f="$FAKE_API/$(printf '%s' "$2" | tr '/?=&' '____').json"; [ -f "$f" ] && cat "$f" && exit 0; echo "fake gh: no $2" >&2; exit 1; fi
printf '%s\\n' "$@" > "$FAKE_API/merge.log"
`;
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

  it('DRY_RUN=1 checks without merging', () => {
    const r = runSh(['9'], { DRY_RUN: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would merge #9/);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });
});
