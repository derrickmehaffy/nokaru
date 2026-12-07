#!/usr/bin/env node
/**
 * The `qa-gate` commit status (docs/ops/qa-gate.md). It is success on a PR's head commit only when:
 *   - the latest trusted comment whose first line starts with `QA:` is `QA: APPROVED <sha>`, where
 *     <sha> is the token right after the verdict and is the current head's FULL 40-character sha
 *     (no short shas: a prefix could match a crafted commit), and it wasn't edited after posting;
 *   - the latest trusted comment whose first line starts with `SECURITY:` is `SECURITY: GO <sha>`
 *     for the same full head sha, and wasn't edited either.
 * A PR whose head is in a fork is never success (it stays pending), on every trigger.
 * Otherwise it is pending (a verdict is missing or names another head) or failure (the latest
 * verdict is CHANGES REQUESTED / BLOCKED / NO-GO, or was edited).
 *
 * "Trusted" means the comment's author has the numeric user id TRUSTED_ID (the owner account,
 * `derrickmehaffy`; ids never change, unlike logins) and is a User. The repository is public and
 * anyone can comment; every session posts as the owner's account, so no other author ever counts.
 *
 * A PR that changes anything under `.github/` is judged like any other (both verdicts on its head),
 * with one tripwire: while auto-merge is enabled on it, the gate is failure. A PR could change the
 * workflows that judge it, so `.github/` PRs are merged by hand after review (docs/ops/qa-gate.md),
 * never by auto-merge. A PR with more changed files than the API listed fails closed.
 *
 * Merge queue (docs/ops/merge-queue.md): required checks must also pass on the queue's temporary
 * merge commit. With --queue-ref and --queue-sha, the script reads the PR number from the queue
 * branch name (`refs/heads/gh-readonly-queue/<base>/pr-<N>-<sha>`), judges that PR at its own
 * current head with exactly the rules above, and posts the result on the queue commit. A ref it
 * can't parse, or a PR whose base isn't the queue's base, is failure, so the entry leaves the
 * queue instead of waiting out the timeout. Each queue entry gets its own run (the ruleset's
 * ALLGREEN grouping), so judging the entry's own PR covers the group. A PR that touches `.github/`
 * is always failure in the queue, approved or not: those land by hand, outside the queue.
 *
 * Security: this script never runs PR code (the workflow checks out the base branch's scripts
 * only), never passes comment text to a shell (gh is called with execFileSync and an argv array),
 * and writes only fixed status descriptions, never comment text.
 *
 *   node .github/scripts/qa-gate.mjs --repo owner/name --pr 123           # evaluate and set the status
 *   node .github/scripts/qa-gate.mjs --repo owner/name --pr 123 --dry-run # print, don't set
 *   node .github/scripts/qa-gate.mjs --repo owner/name --queue-ref <merge_group.head_ref> --queue-sha <merge_group.head_sha>
 *
 * Tested by qa-gate.test.mjs (node --test .github/scripts/*.test.mjs).
 */

export const CONTEXT = 'qa-gate';
export const TRUSTED_AUTHOR = 'derrickmehaffy';
/** The owner account's numeric GitHub user id (gh api users/derrickmehaffy --jq .id). */
export const TRUSTED_ID = 8593673;

/** The first non-blank line of a comment body, trimmed. */
const firstLine = (body) => String(body ?? '').trimStart().split(/\r?\n/, 1)[0].trim();

/**
 * True when the verdict line names exactly `sha`: the token right after the verdict words (for
 * example `QA: APPROVED`) is the full 40-character sha, followed by the end of the line or a space.
 */
export const namesSha = (line, sha, verdict) => {
  const head = String(sha ?? '').toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(head)) return false;
  const words = String(verdict ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^${words} ([0-9a-fA-F]{40})(?:\\s|$)`).exec(line);
  return Boolean(m) && m[1].toLowerCase() === head;
};

const isTrusted = (c, trusted) => c?.user?.id === trusted && c?.user?.type === 'User';
const wasEdited = (c) => Boolean(c.updated_at && c.created_at && c.updated_at !== c.created_at);

/** True when any changed file (or a rename's old path) is under `.github/`. */
export const touchesGithub = (files) =>
  files.some((f) => [f?.filename, f?.previous_filename].some((p) => typeof p === 'string' && p.startsWith('.github/')));

/** The latest trusted comment whose first line starts with `prefix`, or undefined. */
const latestVerdict = (comments, prefix, trusted) =>
  comments
    .filter((c) => isTrusted(c, trusted) && firstLine(c.body).startsWith(prefix))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.id ?? 0) - (b.id ?? 0))
    .pop();

/**
 * Evaluates the gate. `comments` are GitHub issue comments as the REST API returns them
 * ({ id, body, created_at, updated_at, user: { id, login, type } }); `headSha` is the PR's head (40 hex);
 * `autoMerge` is whether auto-merge is enabled on the PR (`pull.auto_merge != null`).
 * `files` are the PR's changed files ({ filename, previous_filename }); `changedFiles` is the PR's
 * `changed_files` count, so a list cut short by the API's cap fails closed.
 * Returns { state: 'success' | 'pending' | 'failure', description } with a fixed description.
 */
export function evaluate({ comments = [], headSha, files = [], changedFiles, autoMerge = false, trusted = TRUSTED_ID }) {
  // The files API lists at most 3,000 files: a bigger PR could hide a .github/ change past the cap
  if (typeof changedFiles === 'number' && changedFiles > files.length) {
    return { state: 'failure', description: 'Too many files to check: merge by hand after review' };
  }
  if (touchesGithub(files) && autoMerge) {
    return { state: 'failure', description: '.github PRs are merged by hand: turn off auto-merge' };
  }

  const qa = latestVerdict(comments, 'QA:', trusted);
  const sec = latestVerdict(comments, 'SECURITY:', trusted);

  if (!qa) return { state: 'pending', description: 'Waiting for a QA verdict on this commit' };
  if (wasEdited(qa)) return { state: 'failure', description: 'The latest QA verdict was edited: post a new one' };
  const qaLine = firstLine(qa.body);
  const qaBad = /^QA: (CHANGES REQUESTED|BLOCKED)\b/.exec(qaLine);
  if (qaBad) {
    return namesSha(qaLine, headSha, qaBad[0])
      ? { state: 'failure', description: 'QA requested changes on this commit' }
      : { state: 'pending', description: 'Waiting for a QA verdict on this commit' };
  }
  if (!namesSha(qaLine, headSha, 'QA: APPROVED')) {
    return { state: 'pending', description: 'Waiting for a QA verdict on this commit' };
  }

  if (!sec) return { state: 'pending', description: 'QA approved; waiting for SECURITY: GO on this commit' };
  if (wasEdited(sec)) return { state: 'failure', description: 'The latest security verdict was edited: post a new one' };
  const secLine = firstLine(sec.body);
  const secBad = /^SECURITY: (NO-GO|NO GO|BLOCKED)\b/.exec(secLine);
  if (secBad) {
    return namesSha(secLine, headSha, secBad[0])
      ? { state: 'failure', description: 'Security said no-go on this commit' }
      : { state: 'pending', description: 'QA approved; waiting for SECURITY: GO on this commit' };
  }
  if (!namesSha(secLine, headSha, 'SECURITY: GO')) {
    return { state: 'pending', description: 'QA approved; waiting for SECURITY: GO on this commit' };
  }
  return { state: 'success', description: 'QA approved and security go for this commit' };
}

/**
 * Parses a merge queue branch ref, `refs/heads/gh-readonly-queue/<base>/pr-<N>-<40 hex>`.
 * Returns { base, pr } (pr as a digit string), or null for anything else.
 */
export function parseQueueRef(ref) {
  const m = /^refs\/heads\/gh-readonly-queue\/([A-Za-z0-9._\/-]+)\/pr-([1-9]\d{0,9})-[0-9a-f]{40}$/.exec(String(ref ?? ''));
  if (!m || m[1].split('/').some((s) => s === '' || s === '.' || s === '..')) return null;
  return { base: m[1], pr: m[2] };
}

/**
 * The status's `target_url`: this workflow run, so a reviewer can check that a `qa-gate` status came
 * from a `qa-gate-evaluate` run of .github/workflows/qa-gate.yml (docs/ops/qa-gate.md).
 */
const targetUrl = () => {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: r, GITHUB_RUN_ID: id } = process.env;
  return server && r && /^\d+$/.test(String(id)) ? ['-f', `target_url=${server}/${r}/actions/runs/${id}`] : [];
};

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

async function main(argv) {
  const { execFileSync } = await import('node:child_process');
  const opts = args(argv);
  const repo = String(opts.repo ?? '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('--repo owner/name is required');
  const gh = (a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const post = (sha, state, description) => {
    if (opts['dry-run']) return;
    gh(['api', '-X', 'POST', `repos/${repo}/statuses/${sha}`,
      '-f', `state=${state}`, '-f', `context=${CONTEXT}`, '-f', `description=${description}`, ...targetUrl()]);
  };

  // Merge queue entry: judge the entry's PR, post on the queue commit
  const queueSha = opts['queue-sha'] === undefined ? undefined : String(opts['queue-sha']);
  let queue = null;
  if (queueSha !== undefined) {
    if (!/^[0-9a-f]{40}$/.test(queueSha)) throw new Error('--queue-sha must be a full 40-character sha');
    queue = parseQueueRef(opts['queue-ref']);
    if (!queue) {
      console.log('Unrecognised merge queue ref: qa-gate = failure.');
      return post(queueSha, 'failure', 'Unrecognised merge queue branch: merge by hand');
    }
  }
  if (!queue) return judge({ opts, repo, gh, post, queue, queueSha });
  // In the queue, an error (API failure, bad JSON) must not leave the entry waiting out the timeout
  try {
    return await judge({ opts, repo, gh, post, queue, queueSha });
  } catch (e) {
    console.log('The gate could not judge this queue entry: qa-gate = failure.');
    post(queueSha, 'failure', 'The gate could not judge this entry: re-queue it');
    throw e;
  }
}

/** Judges one PR (or one queue entry's PR) and posts the qa-gate status. */
async function judge({ opts, repo, gh, post, queue, queueSha }) {
  const pr = queue ? queue.pr : String(opts.pr ?? '');
  if (!/^\d+$/.test(pr)) throw new Error('--pr <number> is required');
  const where = queue ? `queue entry ${queueSha.slice(0, 7)} for PR #${pr}` : `PR #${pr}`;

  const pull = JSON.parse(gh(['api', `repos/${repo}/pulls/${pr}`]));
  const headSha = pull.head?.sha;
  const target = queue ? queueSha : headSha;
  if (queue && pull.base?.ref !== queue.base) {
    console.log(`${where}: the PR's base is not the queue's base: qa-gate = failure.`);
    return post(target, 'failure', 'PR base does not match the merge queue: merge by hand');
  }
  if (pull.state !== 'open') {
    if (queue) return post(target, 'failure', 'The queued PR is not open');
    return console.log(`PR #${pr} is ${pull.state}: nothing to do.`);
  }
  if (pull.head?.repo?.full_name !== repo) {
    // A fork's head is never gated green (the comment trigger would otherwise reach it)
    console.log(`${where} comes from a fork: qa-gate stays ${queue ? 'failure' : 'pending'}.`);
    return post(target, queue ? 'failure' : 'pending', 'Fork PRs are not gated: merge by hand');
  }
  // --paginate --slurp: one JSON array of pages, each an array of comments
  const pages = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/issues/${pr}/comments?per_page=100`]));
  const comments = pages.flat();
  const files = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/pulls/${pr}/files?per_page=100`])).flat();
  // The queue commit must contain the head that was judged (security, #373): compare says the head
  // is an ancestor when the queue commit is not behind it. Anything else fails closed.
  if (queue) {
    let contains = false;
    if (/^[0-9a-f]{40}$/.test(String(headSha))) {
      const cmp = JSON.parse(gh(['api', `repos/${repo}/compare/${headSha}...${queueSha}`]));
      contains = cmp.behind_by === 0 && (cmp.status === 'ahead' || cmp.status === 'identical');
    }
    if (!contains) {
      console.log(`${where}: the queue commit does not contain the PR head: qa-gate = failure.`);
      return post(target, 'failure', 'The queue commit does not contain the approved PR head');
    }
  }
  // A .github/ PR never passes in the queue: GitHub doesn't document which qa-gate.yml a merge_group
  // run uses, so such PRs land only by hand (docs/ops/merge-queue.md), never through the queue
  if (queue && (touchesGithub(files) || (typeof pull.changed_files === 'number' && pull.changed_files > files.length))) {
    console.log(`${where}: touches .github/ (or too many files to check): qa-gate = failure.`);
    return post(target, 'failure', '.github PRs are merged by hand, not through the queue');
  }
  const { state, description } = evaluate({
    comments, headSha, files, changedFiles: pull.changed_files, autoMerge: pull.auto_merge != null,
  });
  // In the queue, pending would only wait out the timeout: anything but success ejects the entry
  const finalState = queue && state === 'pending' ? 'failure' : state;
  console.log(`${where} at ${String(headSha).slice(0, 7)}: ${CONTEXT} = ${finalState} (${description})`);
  post(target, finalState, description);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
