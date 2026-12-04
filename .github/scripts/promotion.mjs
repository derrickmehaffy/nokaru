#!/usr/bin/env node
/**
 * The `promotion` commit status on PRs into `production` (docs/ops/production-branch.md §3, §6).
 * Production's tree must always equal a main commit that came through main with QA and security
 * stamps. A PR into production passes in exactly one of three shapes:
 *
 *   ordinary  the head is a main commit:
 *               (a) the head is an ancestor of main (every commit came through main);
 *               (b) every first-parent main commit in production..head is the merge commit of a
 *                   merged PR into main whose own comments still give that PR's head QA: APPROVED
 *                   and SECURITY: GO (qa-gate's rules, recomputed here, so a stamp is bound to that
 *                   exact head), and whose head also had `qa-gate: success` set by a run of
 *                   .github/workflows/qa-gate.yml in this repository;
 *               (c) the head is ahead of production.
 *   sync      after a rollback: a commit whose first parent passes (a) and (b), whose second parent
 *             is production's head, whose tree is exactly its first parent's tree, and whose tree
 *             differs from production's.
 *   rollback  head branch `rollback/…`: one commit whose only parent is production's head and whose
 *             tree equals the tree of one of production's earlier first-parent commits.
 *
 * Every shape also needs (d): GitHub's test merge (`merge_commit_sha`) has the same tree as the
 * head, so merging leaves production exactly that tree. It fails closed while the test merge isn't
 * ready (`mergeable: null`, or a merge commit whose parents aren't production's head and the PR's
 * head): the status stays pending and is re-evaluated on the next push to the PR or production.
 *
 * Security: this script never runs PR code. The workflow checks out production's own
 * .github/scripts and only reads PR commits as git data (rev-list, trees). gh and git are called
 * with argv arrays, and the status description is always one of the fixed strings below.
 *
 *   node .github/scripts/promotion.mjs --repo owner/name --pr 123        # evaluate one PR, set its status
 *   node .github/scripts/promotion.mjs --repo owner/name --all-open      # every open PR into production
 *   add --dry-run to print without setting a status
 *
 * Expects origin/main and origin/production in the current repository (the workflow fetches them).
 * Tested by promotion.test.mjs (node --test .github/scripts/*.test.mjs).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { evaluate as qaGate } from './qa-gate.mjs';

export const CONTEXT = 'promotion';
export const PRODUCTION = 'production';
export const MAIN = 'main';
export const QA_GATE_WORKFLOW = '.github/workflows/qa-gate.yml';
/** More first-parent commits than this in one promotion fails: promote an earlier main commit first. */
export const MAX_RANGE = 250;
/** How far back a rollback may reach on production's first-parent history. */
export const ROLLBACK_DEPTH = 50;
/** A pending result is re-checked this many times, this far apart, before it is posted. */
const RETRIES = 6;
const RETRY_MS = 10_000;

const SHA = /^[0-9a-f]{40}$/;
const result = (state, description) => ({ state, description });

/** Git helpers over a repository directory. Every call is an argv array; refs are checked first. */
export function gitTools(cwd) {
  const run = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  const verify = (ref) => run(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  return {
    rev: verify,
    tree: (sha) => run(['rev-parse', '--verify', '--end-of-options', `${sha}^{tree}`]),
    parents: (sha) => run(['rev-list', '--parents', '-n', '1', '--end-of-options', sha]).split(/\s+/).slice(1),
    isAncestor: (a, b) => spawnSync('git', ['merge-base', '--is-ancestor', '--end-of-options', a, b], { cwd }).status === 0,
    firstParents: (head, exclude, limit) =>
      run(['rev-list', '--first-parent', ...(limit ? ['-n', String(limit)] : []), '--end-of-options', head, ...(exclude ? [`^${exclude}`] : [])])
        .split('\n').filter(Boolean),
    fetchPr: (pr) => run(['fetch', '--quiet', '--no-tags', 'origin', `+refs/pull/${pr}/head:refs/remotes/origin/pr/${pr}`]),
  };
}

/**
 * Checks (b) for every first-parent main commit in production..tip. `api(path)` returns parsed JSON;
 * `api(path, { all: true })` returns every page of a list. Returns null when every commit is
 * stamped, or the fixed failure.
 */
export function checkStamps({ git, api, repo, tip, prodHead }) {
  const commits = git.firstParents(tip, prodHead);
  if (commits.length > MAX_RANGE) return result('failure', `More than ${MAX_RANGE} main commits: promote an earlier main commit first`);
  const runs = new Map();
  const runPath = (id) => {
    if (!runs.has(id)) {
      const r = api(`repos/${repo}/actions/runs/${id}`);
      runs.set(id, r?.repository?.full_name === repo ? r?.path : undefined);
    }
    return runs.get(id);
  };
  const runUrl = new RegExp(`^https://github\\.com/${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/actions/runs/(\\d+)$`);
  for (const sha of commits) {
    const pulls = api(`repos/${repo}/commits/${sha}/pulls`) ?? [];
    const pull = pulls.find((p) => p?.merged_at && p?.base?.ref === MAIN && p?.merge_commit_sha === sha);
    if (!pull) return result('failure', 'A main commit in this promotion has no merged PR into main');
    const head = pull.head?.sha;
    if (!SHA.test(String(head))) return result('failure', 'A main commit in this promotion has no merged PR into main');
    const status = (api(`repos/${repo}/commits/${head}/status`)?.statuses ?? []).find((s) => s?.context === 'qa-gate');
    if (status?.state !== 'success') return result('failure', 'A PR in this promotion was merged without qa-gate success');
    const m = runUrl.exec(String(status.target_url ?? ''));
    if (!m || runPath(m[1]) !== QA_GATE_WORKFLOW) return result('failure', 'A qa-gate status in this promotion did not come from qa-gate.yml');
    // The status alone isn't bound to this head (anyone with the owner's token can post one), so
    // recompute the verdicts from the PR's own comments: both must name this exact head sha
    if (!Number.isInteger(pull.number)) return result('failure', 'A main commit in this promotion has no merged PR into main');
    const comments = api(`repos/${repo}/issues/${pull.number}/comments?per_page=100`, { all: true }) ?? [];
    if (qaGate({ comments, headSha: head }).state !== 'success') {
      return result('failure', "A PR in this promotion lacks QA and security verdicts on its head");
    }
  }
  return null;
}

/**
 * Evaluates one PR. `pull` is the REST pull request; `prodHeadApi` is production's head per the API;
 * `mergeCommit` is the REST git commit of `pull.merge_commit_sha` ({ tree: { sha }, parents: [{ sha }] }).
 * Returns { state, description }.
 */
export function evaluate({ git, api, repo, pull, prodHeadApi, mergeCommit }) {
  if (pull?.state !== 'open') return result('failure', 'This PR is not open');
  if (pull?.base?.ref !== PRODUCTION) return result('failure', 'Only PRs into production are judged here');
  if (pull?.head?.repo?.full_name !== repo) return result('failure', 'Promotions come from branches in this repository');
  const head = String(pull.head.sha ?? '');
  if (!SHA.test(head)) return result('failure', 'This PR has no head commit');

  const prodHead = git.rev(`origin/${PRODUCTION}`);
  if (prodHead !== prodHeadApi) return result('pending', 'Production moved while checking: re-evaluating');
  const mainHead = git.rev(`origin/${MAIN}`);
  const headTree = git.tree(head);
  const prodTree = git.tree(prodHead);
  const parents = git.parents(head);

  let tip; // the main commit whose stamps must be checked (none for a rollback)
  if (String(pull.head.ref ?? '').startsWith('rollback/')) {
    if (parents.length !== 1 || parents[0] !== prodHead) return result('failure', 'A rollback is one commit on top of production');
    if (headTree === prodTree) return result('failure', 'This rollback changes nothing');
    // production's own current tree is already refused above, so its whole recent first-parent history counts
    const earlier = git.firstParents(prodHead, null, ROLLBACK_DEPTH).map((c) => git.tree(c));
    if (!earlier.includes(headTree)) return result('failure', "A rollback must restore one of production's earlier trees");
  } else if (git.isAncestor(head, mainHead)) {
    if (git.isAncestor(head, prodHead) || headTree === prodTree) return result('failure', 'Nothing to promote: production already has this');
    tip = head;
  } else if (parents.length === 2 && parents[1] === prodHead) {
    if (!git.isAncestor(parents[0], mainHead)) return result('failure', "A sync promotion's first parent must be on main");
    if (headTree !== git.tree(parents[0])) return result('failure', "A sync promotion's tree must equal its main commit's");
    if (headTree === prodTree) return result('failure', 'Nothing to promote: production already has this');
    tip = parents[0];
  } else {
    return result('failure', 'The head is not on main (promote a main commit, or a sync or rollback)');
  }

  // (d) the test merge, failing closed while GitHub hasn't computed it for these two heads
  if (pull.mergeable === false) return result('failure', 'This PR conflicts with production');
  if (pull.mergeable !== true || !SHA.test(String(pull.merge_commit_sha ?? ''))) {
    return result('pending', 'GitHub is still computing the test merge: re-evaluating');
  }
  const mergeParents = (mergeCommit?.parents ?? []).map((p) => p?.sha);
  if (mergeCommit?.sha !== pull.merge_commit_sha || mergeParents.length !== 2 || mergeParents[0] !== prodHead || mergeParents[1] !== head) {
    return result('pending', 'The test merge is out of date: re-evaluating');
  }
  if (mergeCommit?.tree?.sha !== headTree) {
    return result('failure', 'Merging would not leave production equal to the head: use a sync promotion');
  }

  if (tip) {
    const stamps = checkStamps({ git, api, repo, tip, prodHead });
    if (stamps) return stamps;
  }
  return tip
    ? result('success', tip === head ? 'Every commit came through main with QA and security stamps' : 'Sync promotion: production becomes this main commit')
    : result('success', "Rollback to one of production's earlier trees");
}

/** Reads `--key value` pairs and bare flags. */
const args = (argv) => {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true;
    else out[a.slice(2)] = argv[++i];
  }
  return out;
};

/** The status's `target_url`: this run, so anyone can check a `promotion` status came from promotion.yml. */
const targetUrl = () => {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: r, GITHUB_RUN_ID: id } = process.env;
  return server && r && /^\d+$/.test(String(id)) ? ['-f', `target_url=${server}/${r}/actions/runs/${id}`] : [];
};

/**
 * Production or the PR may have moved while a judgement ran: a success is only posted if both
 * heads are still the ones judged, re-read from the API just before posting. Otherwise pending.
 */
export function confirm({ api, repo, pr, out }) {
  if (out.state !== 'success') return result(out.state, out.description);
  const prodNow = api(`repos/${repo}/git/ref/heads/${PRODUCTION}`)?.object?.sha;
  const headNow = api(`repos/${repo}/pulls/${pr}`)?.head?.sha;
  if (!out.prodHeadApi || prodNow !== out.prodHeadApi || headNow !== out.pull?.head?.sha) {
    return result('pending', 'Production or the PR moved while checking: re-evaluating');
  }
  return result(out.state, out.description);
}

/** Evaluates one PR number end to end (API reads, PR head fetch, then evaluate). */
export function judge({ git, api, repo, pr }) {
  const pull = api(`repos/${repo}/pulls/${pr}`);
  if (pull?.state === 'open' && pull?.base?.ref === PRODUCTION && pull?.head?.repo?.full_name === repo) git.fetchPr(pr);
  const prodHeadApi = api(`repos/${repo}/git/ref/heads/${PRODUCTION}`)?.object?.sha;
  const mergeCommit = SHA.test(String(pull?.merge_commit_sha ?? '')) ? api(`repos/${repo}/git/commits/${pull.merge_commit_sha}`) : undefined;
  return { pull, prodHeadApi, ...evaluate({ git, api, repo, pull, prodHeadApi, mergeCommit }) };
}

function main(argv) {
  const opts = args(argv);
  const repo = String(opts.repo ?? '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('--repo owner/name is required');
  const gh = (a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const api = (path, { all = false } = {}) =>
    all ? JSON.parse(gh(['api', '--paginate', '--slurp', path])).flat() : JSON.parse(gh(['api', path]));
  const git = gitTools(process.cwd());

  let prs;
  if (opts['all-open']) {
    const pages = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/pulls?state=open&base=${PRODUCTION}&per_page=100`]));
    prs = pages.flat().map((p) => String(p.number));
  } else {
    prs = [String(opts.pr ?? '')];
    if (!/^\d+$/.test(prs[0])) throw new Error('--pr <number> or --all-open is required');
  }
  for (const pr of prs) {
    // GitHub computes the test merge after a push; give it a minute before settling on pending
    let out = judge({ git, api, repo, pr });
    for (let i = 0; i < RETRIES && out.state === 'pending'; i++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
      out = judge({ git, api, repo, pr });
    }
    const { pull } = out;
    const head = String(pull?.head?.sha ?? '');
    const { state, description } = confirm({ api, repo, pr, out });
    console.log(`PR #${pr} at ${head.slice(0, 7)}: ${CONTEXT} = ${state} (${description})`);
    if (opts['dry-run'] || !SHA.test(head)) continue;
    gh(['api', '-X', 'POST', `repos/${repo}/statuses/${head}`,
      '-f', `state=${state}`, '-f', `context=${CONTEXT}`, '-f', `description=${description}`, ...targetUrl()]);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
