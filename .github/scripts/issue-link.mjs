#!/usr/bin/env node
/**
 * The `issue-link` check (advisory): a feat or fix PR should say which issue it closes, with
 * `Closes #N` (or fixes/resolves, any tense, or `owner/repo#N`), or `Refs #N` for partial work.
 * docs, test, ci, chore and the other types may say "None". It never fails: a missing link is a
 * warning and a line in the step summary. PRs opened before the check started are exempt, as are
 * release PRs and Dependabot's.
 *
 * Security: the PR title and body are untrusted. They are read from the event file, never from the
 * shell, and only the issue numbers this script parsed reach a workflow command.
 */
import { parseTitle } from './pr-title.mjs';

/** Types that should link an issue. */
export const LINK_TYPES = ['feat', 'fix'];
export const EXEMPT_AUTHORS = ['dependabot[bot]'];

// A keyword, then a colon or spaces, then `#N`, `owner/repo#N` or an issue URL. The keyword must
// start a word, so "prefixes #3" doesn't count; a bare `#N` in prose doesn't either. The colon and
// the spaces are one alternation, so a long run of spaces can't backtrack quadratically (#934).
const LINK = /(?<![\w-])(close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)(?::\s*|\s+)(?:(?:[\w.-]+\/[\w.-]+)?#(\d+)|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/(\d+))\b/gi;

/** The issue numbers the body links, in order, each once. */
export function linkedIssues(body) {
  const text = String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
  const out = [];
  for (const m of text.matchAll(LINK)) {
    const n = Number(m[2] ?? m[3]);
    if (n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

/** 'ok' (linked), 'exempt' (no link needed) or 'warn' (a feat or fix PR with no link). */
export function needsLink({ title, body, createdAt, cutoff, author }) {
  if (EXEMPT_AUTHORS.includes(author)) return 'exempt';
  const created = Date.parse(createdAt);
  const since = Date.parse(cutoff);
  if (Number.isNaN(since)) throw new Error(`Bad cutoff: ${cutoff}`);
  if (!Number.isNaN(created) && created < since) return 'exempt';
  const { type } = parseTitle(title);
  if (!LINK_TYPES.includes(type)) return 'exempt';
  return linkedIssues(body).length > 0 ? 'ok' : 'warn';
}

async function main() {
  const { readFileSync, appendFileSync } = await import('node:fs');
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event.pull_request;
  if (!pr) throw new Error('Not a pull_request event.');
  const verdict = needsLink({
    title: pr.title,
    body: pr.body,
    createdAt: pr.created_at,
    cutoff: process.env.ISSUE_LINK_SINCE,
    author: pr.user?.login,
  });
  if (verdict === 'ok') console.log(`Linked: ${linkedIssues(pr.body).map((n) => `#${n}`).join(', ')}`);
  else if (verdict === 'exempt') console.log('No issue link needed for this PR.');
  else {
    const message = 'A feat or fix PR should link its issue: add "Closes #N" (or "Refs #N" for partial work) under "Linked issue".';
    console.log(`::warning title=issue-link::${message}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### No linked issue\n\n${message} This check is advisory: it doesn't block the merge.\n`);
    }
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code), (e) => {
    console.error(e.message);
    process.exit(2);
  });
}
