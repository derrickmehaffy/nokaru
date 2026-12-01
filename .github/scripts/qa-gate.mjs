#!/usr/bin/env node
/**
 * The `qa-gate` commit status (docs/ops/qa-gate.md). It is success on a PR's head commit only when:
 *   - the latest trusted comment whose first line starts with `QA:` is `QA: APPROVED <sha>`,
 *     naming the current head (7 or more hex characters of it, in that first line), and wasn't
 *     edited after posting;
 *   - the latest trusted comment whose first line starts with `SECURITY:` is `SECURITY: GO <sha>`
 *     for the same head, and wasn't edited either.
 * Otherwise it is pending (a verdict is missing or names another head) or failure (the latest
 * verdict is CHANGES REQUESTED / BLOCKED / NO-GO, or was edited).
 *
 * "Trusted" means the comment's author login is exactly TRUSTED_AUTHOR (the repository is public:
 * anyone can comment) and the account is a User. Every session posts as the owner's account, so
 * no other author ever counts.
 *
 * Security: this script never runs PR code (the workflow checks out the base branch's scripts
 * only), never passes comment text to a shell (gh is called with execFileSync and an argv array),
 * and writes only fixed status descriptions, never comment text.
 *
 *   node .github/scripts/qa-gate.mjs --repo owner/name --pr 123           # evaluate and set the status
 *   node .github/scripts/qa-gate.mjs --repo owner/name --pr 123 --dry-run # print, don't set
 *
 * Tested by qa-gate.test.mjs (node --test .github/scripts/*.test.mjs).
 */

export const CONTEXT = 'qa-gate';
export const TRUSTED_AUTHOR = 'derrickmehaffy';

const HEX_SHA = /\b[0-9a-f]{7,40}\b/g;

/** The first non-blank line of a comment body, trimmed. */
const firstLine = (body) => String(body ?? '').trimStart().split(/\r?\n/, 1)[0].trim();

/** True when the line names `sha`: one of its hex tokens (7–40 chars) is a prefix of the sha. */
export const namesSha = (line, sha) => {
  const head = String(sha ?? '').toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(head)) return false;
  return (line.toLowerCase().match(HEX_SHA) ?? []).some((h) => head.startsWith(h));
};

const isTrusted = (c, trusted) => c?.user?.login === trusted && (c?.user?.type ?? 'User') === 'User';
const wasEdited = (c) => Boolean(c.updated_at && c.created_at && c.updated_at !== c.created_at);

/** The latest trusted comment whose first line starts with `prefix`, or undefined. */
const latestVerdict = (comments, prefix, trusted) =>
  comments
    .filter((c) => isTrusted(c, trusted) && firstLine(c.body).startsWith(prefix))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.id ?? 0) - (b.id ?? 0))
    .pop();

/**
 * Evaluates the gate. `comments` are GitHub issue comments as the REST API returns them
 * ({ id, body, created_at, updated_at, user: { login, type } }); `headSha` is the PR's head (40 hex).
 * Returns { state: 'success' | 'pending' | 'failure', description } with a fixed description.
 */
export function evaluate({ comments = [], headSha, trusted = TRUSTED_AUTHOR }) {
  const qa = latestVerdict(comments, 'QA:', trusted);
  const sec = latestVerdict(comments, 'SECURITY:', trusted);

  if (!qa) return { state: 'pending', description: 'Waiting for a QA verdict on this commit' };
  if (wasEdited(qa)) return { state: 'failure', description: 'The latest QA verdict was edited: post a new one' };
  const qaLine = firstLine(qa.body);
  if (/^QA: (CHANGES REQUESTED|BLOCKED)\b/.test(qaLine)) {
    return namesSha(qaLine, headSha)
      ? { state: 'failure', description: 'QA requested changes on this commit' }
      : { state: 'pending', description: 'Waiting for a QA verdict on this commit' };
  }
  if (!/^QA: APPROVED\b/.test(qaLine) || !namesSha(qaLine, headSha)) {
    return { state: 'pending', description: 'Waiting for a QA verdict on this commit' };
  }

  if (!sec) return { state: 'pending', description: 'QA approved; waiting for SECURITY: GO on this commit' };
  if (wasEdited(sec)) return { state: 'failure', description: 'The latest security verdict was edited: post a new one' };
  const secLine = firstLine(sec.body);
  if (/^SECURITY: (NO-GO|NO GO|BLOCKED)\b/.test(secLine)) {
    return namesSha(secLine, headSha)
      ? { state: 'failure', description: 'Security said no-go on this commit' }
      : { state: 'pending', description: 'QA approved; waiting for SECURITY: GO on this commit' };
  }
  if (!/^SECURITY: GO\b/.test(secLine) || !namesSha(secLine, headSha)) {
    return { state: 'pending', description: 'QA approved; waiting for SECURITY: GO on this commit' };
  }
  return { state: 'success', description: 'QA approved and security go for this commit' };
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

async function main(argv) {
  const { execFileSync } = await import('node:child_process');
  const opts = args(argv);
  const repo = String(opts.repo ?? '');
  const pr = String(opts.pr ?? '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('--repo owner/name is required');
  if (!/^\d+$/.test(pr)) throw new Error('--pr <number> is required');
  const gh = (a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

  const pull = JSON.parse(gh(['api', `repos/${repo}/pulls/${pr}`]));
  const headSha = pull.head?.sha;
  if (pull.state !== 'open') return console.log(`PR #${pr} is ${pull.state}: nothing to do.`);
  // --paginate --slurp: one JSON array of pages, each an array of comments
  const pages = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/issues/${pr}/comments?per_page=100`]));
  const comments = pages.flat();
  const { state, description } = evaluate({ comments, headSha });
  console.log(`PR #${pr} at ${String(headSha).slice(0, 7)}: ${CONTEXT} = ${state} (${description})`);
  if (opts['dry-run']) return;
  gh(['api', '-X', 'POST', `repos/${repo}/statuses/${headSha}`,
    '-f', `state=${state}`, '-f', `context=${CONTEXT}`, '-f', `description=${description}`]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
