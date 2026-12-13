#!/usr/bin/env node
/**
 * PM helper: merge a PR into `production`, but only if its `promotion` status is genuine
 * (docs/ops/production-branch.md; Security's condition on #599).
 *
 * Any workflow that declares `statuses: write` could post `promotion: success`, including one on a
 * freshly pushed branch. So this refuses unless the head's LATEST `promotion` status:
 *   - is success, and its target_url is exactly https://github.com/<repo>/actions/runs/<id>;
 *   - links a run of exactly `.github/workflows/promotion.yml` in this repository, not from a fork,
 *     with conclusion success;
 *   - ran production's own copy of that file: event pull_request_target, push or
 *     workflow_dispatch, head_branch `production`, and a head_sha that production already contains
 *     (production only moves by reviewed promotions, so its promotion.yml is the reviewed one).
 * A pull_request_target run can't show that: GitHub reports its head_branch and head_sha as the PR's,
 * and nothing in the run names the base whose YAML ran. So when the latest status comes from one,
 * this dispatches production's promotion.yml for this PR itself and trusts only that run, never the
 * status (Security's conditions after #698): it must be promotion.yml, event workflow_dispatch, on
 * production at the head read just before dispatching, by this token's user, completed with
 * success, and its log must name exactly this PR. The run is found by the id the dispatch call
 * returns, or else by those fields, created after the call; two matches refuse. It waits at most
 * 5 minutes. If production moved meanwhile, it refuses: run it again.
 * A genuine run proves only that promotion.yml ran somewhere on production, not that it judged THIS
 * head (a forged status can cite any real run). So it then judges the PR itself, with production's
 * own .github/scripts/promotion.mjs and qa-gate.mjs (git show from origin/production into a fresh
 * directory): judge() then confirm(), posting nothing. Only a success, for the head read above, goes on.
 * Then: gh pr merge N --merge --match-head-commit <head>, a merge commit pinned to that head.
 *
 *   scripts/promote-merge.sh <PR number>       # or: node scripts/promote-merge.mjs <PR number>
 *   DRY_RUN=1 scripts/promote-merge.sh <N>     # check only (never dispatches)
 *
 * Exit codes: 0 merged (or would merge), 2 refused, 1 error. NOKARU_REPO overrides the repository.
 * Tested by scripts/promote-merge.test.mjs (node --test scripts/promote-merge.test.mjs).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PRODUCTION = 'production';
export const WORKFLOW = '.github/workflows/promotion.yml';
const EVENTS = new Set(['pull_request_target', 'push', 'workflow_dispatch']);
const SHA = /^[0-9a-f]{40}$/;
export const DISPATCH_WAIT_MS = 5 * 60 * 1000;
export const POLL_MS = 10 * 1000;
/** Clock skew allowed between this machine and GitHub when matching a dispatched run by time. */
const SKEW_MS = 30 * 1000;
const JOB = 'promotion-evaluate';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

/** Git helpers in `cwd`; every call is an argv array. */
export function gitTools(cwd) {
  const run = (args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  return {
    cwd,
    /** A file's bytes at a commit, or undefined when it has none. */
    show: (ref, file) => {
      const r = spawnSync('git', ['show', '--end-of-options', `${ref}:${file}`], { cwd, maxBuffer: 16 * 1024 * 1024 });
      return r.status === 0 ? r.stdout : undefined;
    },
    fetch: () => run(['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', `+refs/heads/${PRODUCTION}:refs/remotes/origin/${PRODUCTION}`]),
    rev: (ref) => run(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]),
    tree: (sha) => run(['rev-parse', '--verify', '--end-of-options', `${sha}^{tree}`]),
    parents: (sha) => run(['rev-list', '--parents', '-n', '1', '--end-of-options', sha]).split(/\s+/).slice(1),
    isAncestor: (a, b) => spawnSync('git', ['merge-base', '--is-ancestor', '--end-of-options', a, b], { cwd }).status === 0,
    fetchPr: (pr) => run(['fetch', '--quiet', '--no-tags', 'origin', `+refs/pull/${pr}/head:refs/remotes/origin/pr/${pr}`]),
  };
}

export const CHECK_FILES = ['promotion.mjs', 'qa-gate.mjs'];

/**
 * Production's own promotion check (.github/scripts/promotion.mjs and the qa-gate.mjs it imports),
 * copied from origin/production into a fresh directory and imported from there. Never the working
 * tree's copy: that could be any branch.
 */
export async function loadProductionCheck(git) {
  const dir = mkdtempSync(join(tmpdir(), 'nokaru-promote-merge-'));
  try {
    for (const f of CHECK_FILES) {
      const body = git.show(`origin/${PRODUCTION}`, `.github/scripts/${f}`);
      if (body === undefined) refuse(`production has no .github/scripts/${f}, so its promotion check can't be run`);
      writeFileSync(join(dir, f), body);
    }
    const mod = await import(pathToFileURL(join(dir, 'promotion.mjs')).href);
    for (const fn of ['judge', 'confirm', 'gitTools']) {
      if (typeof mod[fn] !== 'function') refuse(`production's promotion.mjs has no ${fn}()`);
    }
    return mod;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The PR number a promotion-evaluate job judged, from its log: the step's env block echoes
 * `PR: <n>`. Only ever read from a run of production's own promotion.yml, so the echo is trusted.
 */
export function prFromLog(log) {
  const found = [...String(log ?? '').matchAll(/^\S+ {2,}PR: (.*?)\s*$/gm)].map((m) => m[1]);
  return found.length === 1 ? found[0] : undefined;
}

/**
 * Dispatches production's promotion.yml for `pr`, waits for that run, and checks it is genuine and
 * judged this PR on production at `prodHead`. Resolves to the run; rejects with Refused.
 */
export async function dispatchedRun({ api, repo, pr, prodHead, dispatch, jobLog, sleep, now }) {
  const actor = api('user')?.login;
  if (!actor) refuse("can't tell which user this token is, so the dispatched run can't be matched");
  const started = now();
  const res = dispatch(String(pr));
  let id = res?.workflow_run_id;
  let run;
  for (;;) {
    if (id) {
      run = api(`repos/${repo}/actions/runs/${id}`);
    } else {
      const list = api(`repos/${repo}/actions/workflows/promotion.yml/runs?event=workflow_dispatch&branch=${PRODUCTION}&per_page=20`)?.workflow_runs ?? [];
      const found = list.filter((r) => r?.path === WORKFLOW && r?.event === 'workflow_dispatch' && r?.head_branch === PRODUCTION &&
        r?.head_sha === prodHead && r?.actor?.login === actor && Date.parse(r?.created_at) >= started - SKEW_MS);
      if (found.length > 1) refuse(`${found.length} dispatched promotion runs match, so which one judged #${pr} is ambiguous: dispatch by hand and check it`);
      run = found[0];
      id = run?.id;
    }
    if (run?.status === 'completed') break;
    if (now() - started >= DISPATCH_WAIT_MS) {
      refuse(`the dispatched promotion run did not finish within 5 minutes${run?.html_url ? `: ${run.html_url}` : ' (no run found)'}`);
    }
    await sleep(POLL_MS);
  }
  if (run?.repository?.full_name !== repo || run?.head_repository?.full_name !== repo) refuse('the dispatched promotion run is not in this repository');
  if (run?.path !== WORKFLOW) refuse(`the dispatched run's workflow is ${run?.path ?? 'unknown'}, not ${WORKFLOW}`);
  if (run?.event !== 'workflow_dispatch') refuse(`the dispatched run was a ${run?.event ?? 'unknown'} event, not workflow_dispatch`);
  if (run?.head_branch !== PRODUCTION) refuse(`the dispatched run ran from ${run?.head_branch ?? 'an unknown branch'}, not production`);
  if (run?.head_sha !== prodHead) refuse(`the dispatched run ran on production at ${String(run?.head_sha ?? 'unknown').slice(0, 7)}, not at its head ${prodHead.slice(0, 7)}`);
  if (run?.actor?.login !== actor) refuse(`the dispatched run was started by ${run?.actor?.login ?? 'unknown'}, not this token's user`);
  if (run?.conclusion !== 'success') refuse(`the dispatched promotion run's conclusion is ${run?.conclusion ?? 'unknown'}: ${run?.html_url ?? ''}`);
  const jobs = api(`repos/${repo}/actions/runs/${run.id}/jobs`)?.jobs ?? [];
  if (jobs.length !== 1 || jobs[0]?.name !== JOB) refuse(`expected one ${JOB} job in the dispatched run, found ${jobs.length}`);
  const judgedPr = prFromLog(jobLog(jobs[0].id));
  if (judgedPr === undefined) refuse(`can't read which PR the dispatched run judged: ${run.html_url ?? ''}`);
  if (judgedPr !== String(pr)) refuse(`the dispatched run was for PR ${judgedPr || '(all open)'}, not #${pr}`);
  return run;
}

/**
 * Checks everything; resolves to the head sha to merge, or rejects with Refused and the reason.
 * `dispatch(pr)`, `jobLog(jobId)`, `sleep(ms)` and `now()` are needed only when the status came
 * from a pull_request_target run; without `dispatch` (DRY_RUN) that refuses.
 */
export async function check({ api, git, repo, pr, dispatch, jobLog, sleep, now }) {
  if (!/^\d+$/.test(String(pr))) refuse('the PR number must be digits');
  const pull = api(`repos/${repo}/pulls/${pr}`);
  if (pull?.state !== 'open') refuse(`#${pr} is not open`);
  if (pull?.base?.ref !== PRODUCTION) refuse(`#${pr} is not into production`);
  if (pull?.head?.repo?.full_name !== repo) refuse(`#${pr} comes from a fork`);
  const head = String(pull?.head?.sha ?? '');
  if (!SHA.test(head)) refuse(`#${pr} has no head commit`);

  // The LATEST promotion status (the combined status keeps one per context, the newest)
  const statuses = api(`repos/${repo}/commits/${head}/status`)?.statuses ?? [];
  const status = statuses.find((s) => s?.context === 'promotion');
  // Not posted yet (the PR's pull_request_target run is still queued or running): say to wait, not
  // that something failed. Still a refusal: nothing merges without the status.
  if (!status || status.state === 'pending') {
    refuse(`pending: wait for the PR's promotion run (the promotion status on ${head.slice(0, 7)} is ${status ? 'pending' : 'missing'}), then run this again`);
  }
  if (status.state !== 'success') refuse(`the promotion status on ${head.slice(0, 7)} is ${status.state ?? 'unknown'}, not success`);
  const m = new RegExp(`^https://github\\.com/${esc(repo)}/actions/runs/(\\d+)$`).exec(String(status.target_url ?? ''));
  if (!m) refuse('the promotion status does not link a workflow run in this repository');
  const run = api(`repos/${repo}/actions/runs/${m[1]}`);
  if (run?.repository?.full_name !== repo) refuse('the promotion run is not in this repository');
  if (run?.head_repository?.full_name !== repo) refuse('the promotion run came from a fork');
  if (run?.path !== WORKFLOW) refuse(`the promotion status came from ${run?.path ?? 'an unknown workflow'}, not ${WORKFLOW}`);
  if (!EVENTS.has(run?.event)) refuse(`the promotion run was a ${run?.event ?? 'unknown'} event`);
  // GitHub names the PR's branch on a pull_request_target run, never the base's: dispatch instead
  const viaDispatch = run?.event === 'pull_request_target' && run?.head_branch !== PRODUCTION;
  if (!viaDispatch) {
    if (run?.head_branch !== PRODUCTION) refuse(`the promotion run used ${run?.head_branch ?? 'an unknown branch'}'s workflow, not production's`);
    if (run?.conclusion !== 'success') refuse(`the promotion run's conclusion is ${run?.conclusion ?? 'unknown'}`);
  } else if (typeof dispatch !== 'function') {
    refuse("the promotion status came from a pull_request_target run, which can't show it ran production's promotion.yml; run without DRY_RUN to dispatch production's check");
  }

  git.fetch();
  git.fetchPr(pr);
  const prodHead = git.rev(`origin/${PRODUCTION}`);
  if (viaDispatch) {
    await dispatchedRun({ api, repo, pr, prodHead, dispatch, jobLog, sleep, now });
    git.fetch();
    if (git.rev(`origin/${PRODUCTION}`) !== prodHead) refuse('production moved while waiting for the dispatched run: run it again');
  } else {
    const runSha = String(run.head_sha ?? '');
    // merge-base --is-ancestor also fails for a commit this clone doesn't have
    if (!SHA.test(runSha) || !git.isAncestor(runSha, prodHead)) {
      refuse("the promotion run's workflow commit is not on production");
    }
  }

  // Judge it here with production's own check: the status's run may be any genuine run
  const promotion = await loadProductionCheck(git);
  const out = promotion.judge({ git: promotion.gitTools(git.cwd), api, repo, pr: String(pr) });
  const verdict = promotion.confirm({ api, repo, pr: String(pr), out });
  if (verdict?.state !== 'success') {
    refuse(`production's promotion check says ${verdict?.state ?? 'nothing'} for #${pr}: ${verdict?.description ?? 'no description'}`);
  }
  if (out?.pull?.head?.sha !== head) refuse(`#${pr} moved while checking: run it again`);
  return head;
}

async function main(argv) {
  const repo = process.env.NOKARU_REPO || 'derrickmehaffy/nokaru';
  const pr = String(argv[0] ?? '');
  const gh = (a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // promotion.mjs asks for every page of a PR's comments with { all: true }
  const api = (path, { all = false } = {}) =>
    all ? JSON.parse(gh(['api', '--paginate', '--slurp', path])).flat() : JSON.parse(gh(['api', path]));
  const dry = process.env.DRY_RUN === '1';
  // POST .../dispatches with return_run_details answers with the new run's id
  const dispatch = (n) => {
    if (!/^\d+$/.test(n)) refuse('the PR number must be digits');
    console.error(`the promotion status came from a pull_request_target run: dispatching production's promotion.yml for #${n} and waiting (at most 5 minutes)`);
    const out = gh(['api', '-X', 'POST', `repos/${repo}/actions/workflows/promotion.yml/dispatches`,
      '-f', `ref=${PRODUCTION}`, '-f', `inputs[pr]=${n}`, '-F', 'return_run_details=true']).trim();
    return out ? JSON.parse(out) : {};
  };
  const jobLog = (id) => gh(['api', `repos/${repo}/actions/jobs/${id}/logs`]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let head;
  try {
    head = await check({ api, git: gitTools(process.cwd()), repo, pr, dispatch: dry ? undefined : dispatch, jobLog, sleep, now: Date.now });
  } catch (e) {
    if (e instanceof Refused) {
      // A status that hasn't posted yet isn't a problem to ask about: just run it again later
      console.error(`REFUSED: ${e.message}.${e.message.startsWith('pending:') ? '' : ' Ask CI before merging by hand.'}`);
      process.exit(2);
    }
    throw e;
  }
  if (dry) return console.log(`would merge #${pr} at ${head} with a merge commit`);
  gh(['pr', 'merge', pr, '--repo', repo, '--merge', '--match-head-commit', head]);
  console.log(`merged #${pr} at ${head} into production with a merge commit`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
