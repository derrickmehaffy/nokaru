#!/usr/bin/env node
/**
 * PR title rules (Conventional Commits) and the labels they imply.
 *
 * Pure functions first (tested by pr-title.test.mjs), then a small CLI used by
 * .github/workflows/pr-title.yml (`check`) and .github/workflows/pr-labels.yml (`labels`).
 * The rules are documented in CONTRIBUTING.md and docs/release-labels.md: keep the three in step.
 *
 * No dependencies: Node's standard library and the `gh` CLI that GitHub's runners ship with.
 */

export const TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'build', 'ci', 'chore', 'revert', 'release'];
export const SCOPES = ['app', 'server', 'shared', 'site', 'mcp', 'ci', 'deps', 'release'];
export const MAX_LENGTH = 72;

/** Types whose PRs stay out of the release notes. */
export const SKIP_TYPES = ['docs', 'test', 'ci', 'chore', 'build', 'refactor'];

export const SEMVER_LABELS = ['semver:major', 'semver:minor', 'semver:patch'];

/** The login GitHub shows for labels added with a workflow's GITHUB_TOKEN. */
export const BOT_LOGIN = 'github-actions[bot]';

/** A subject may start with an all-caps acronym of 2 to 5 letters, then a non-letter or the end. */
export const ACRONYM_START = /^[A-Z]{2,5}(?![A-Za-z])/;

const HEADER = /^([a-z]+)(?:\(([^()]*)\))?(!)?: (.*)$/s;

/**
 * Checks one PR title. Answers `{ ok, errors, type, scope, breaking, subject }`; `errors` is a list
 * of plain sentences, empty when the title is fine.
 */
export function parseTitle(raw) {
  const title = String(raw ?? '');
  const errors = [];
  const result = { ok: false, errors, type: null, scope: null, breaking: false, subject: null };

  // Nothing else is parsed from a multi-line title: its pieces could carry a line break into the
  // errors, which are printed as workflow commands (SEC-074)
  if (/[\r\n]/.test(title)) {
    errors.push('The title must be one line.');
    return result;
  }
  if (title !== title.trim()) errors.push('Remove the spaces at the start or end of the title.');
  if (title.length > MAX_LENGTH) errors.push(`The title is ${title.length} characters; the limit is ${MAX_LENGTH}.`);

  const m = HEADER.exec(title.trim());
  if (!m) {
    errors.push('Use the form `type(scope)!: subject`, for example `fix(app): keep the draft when sync fails`. The scope and `!` are optional; one space after the colon.');
    return result;
  }
  const [, type, scope, bang, subject] = m;
  Object.assign(result, { type, scope: scope ?? null, breaking: Boolean(bang), subject });

  if (!TYPES.includes(type)) errors.push(`\`${type}\` isn't a type. Use one of: ${TYPES.join(', ')}.`);
  if (scope !== undefined && !SCOPES.includes(scope)) {
    errors.push(scope === '' ? 'Empty `()`: drop it, or put a scope inside.' : `\`${scope}\` isn't a scope. Use one of: ${SCOPES.join(', ')}, or leave the scope out.`);
  }
  if (!subject || /^\s/.test(subject)) errors.push('Write the subject after exactly one space following the colon.');
  else {
    if (/^[A-Z]/.test(subject) && !ACRONYM_START.test(subject)) {
      errors.push('Start the subject with a lowercase letter, or with an acronym of 2 to 5 capitals (`APK`, `MCP`).');
    }
    if (/\.$/.test(subject)) errors.push('Drop the full stop at the end of the subject.');
  }

  result.ok = errors.length === 0;
  return result;
}

/**
 * A message made safe for a workflow command (`::error title=…::<message>`): `%`, CR and LF are
 * escaped as the runner expects, so text from a PR title can never end the line and start a new
 * command (SEC-074).
 */
export const commandMessage = (text) => String(text ?? '').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** A `BREAKING CHANGE:` (or `BREAKING-CHANGE:`) footer or line anywhere in the PR body. */
export const bodyIsBreaking = (body) => /(^|\n)\s*BREAKING[ -]CHANGE:/.test(String(body ?? ''));

/**
 * The labels a title and body ask for: `{ semver, labels }`. `semver` is one of SEMVER_LABELS or
 * null (types that don't bump on their own); `labels` is every label, `semver` included.
 * An invalid title asks for nothing.
 */
export function desiredLabels(title, body) {
  const t = parseTitle(title);
  if (!t.ok) return { semver: null, labels: [] };
  let semver = null;
  if (t.type === 'feat') semver = 'semver:minor';
  else if (t.type === 'fix' || t.type === 'perf') semver = 'semver:patch';
  if (t.breaking || bodyIsBreaking(body)) semver = 'semver:major';

  const labels = [];
  if (semver) labels.push(semver);
  if (SKIP_TYPES.includes(t.type)) labels.push('changelog:skip');
  if (t.type === 'release') labels.push('release');
  if (t.scope) labels.push(`area:${t.scope}`);
  return { semver, labels };
}

/** Labels this workflow manages: it never touches any other label. */
export const isManaged = (name) =>
  SEMVER_LABELS.includes(name) || name === 'changelog:skip' || name === 'release' || name.startsWith('area:');

/**
 * What to change. `current` is the PR's labels; `addedBy` maps a label name to the login that last
 * added it (from the PR's events). A label someone added by hand is theirs: it is never removed, and
 * a hand-set `semver:*` label stops this workflow from adding or keeping any other `semver:*`.
 *
 * A label with no `labeled` event (events can be missing, e.g. a label set when the PR was opened
 * from the API) counts as the bot's, except a `semver:*` label that differs from the one the title
 * asks for: that one counts as set by hand, so it is kept and wins.
 * Answers `{ add, remove }`.
 */
export function planLabels({ current, addedBy, desired }) {
  const byHand = (name) => {
    if (name in addedBy) return addedBy[name] !== BOT_LOGIN;
    return SEMVER_LABELS.includes(name) && name !== desired.semver;
  };
  const humanSemver = current.some((l) => SEMVER_LABELS.includes(l) && byHand(l));
  const want = new Set(desired.labels.filter((l) => !(humanSemver && SEMVER_LABELS.includes(l))));

  const add = [...want].filter((l) => !current.includes(l));
  const remove = current.filter((l) => isManaged(l) && !want.has(l) && !byHand(l));
  return { add, remove };
}

/** The login that last added each label, from the PR's issue events (oldest first). */
export function lastAddedBy(events) {
  const out = {};
  for (const e of events) if (e.event === 'labeled' && e.label?.name) out[e.label.name] = e.actor?.login ?? null;
  return out;
}

// ---- CLI ---------------------------------------------------------------------------------------

async function main(argv) {
  const { readFileSync, appendFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event.pull_request;
  if (!pr) throw new Error('Not a pull_request event.');

  if (argv[0] === 'check') {
    const t = parseTitle(pr.title);
    if (t.ok) {
      console.log(`PR title OK: ${pr.title}`);
      return 0;
    }
    for (const e of t.errors) console.log(`::error title=PR title::${commandMessage(e)}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        `### PR title needs a fix\n\n\`${pr.title}\`\n\n${t.errors.map((e) => `- ${e}`).join('\n')}\n\nSee CONTRIBUTING.md, "Pull request titles".\n`);
    }
    return 1;
  }

  if (argv[0] === 'labels') {
    const repo = process.env.GITHUB_REPOSITORY;
    const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });
    const desired = desiredLabels(pr.title, pr.body);
    if (!parseTitle(pr.title).ok) {
      console.log('Title is not valid yet (the pr-title check says why); labels left as they are.');
      return 0;
    }
    // Fresh labels: the event payload can be stale when several events arrive close together.
    const pages = (path) => JSON.parse(gh('api', `${path}?per_page=100`, '--paginate', '--slurp').trim() || '[]').flat();
    const current = pages(`repos/${repo}/issues/${pr.number}/labels`).map((l) => l.name);
    const events = pages(`repos/${repo}/issues/${pr.number}/events`);
    const { add, remove } = planLabels({ current, addedBy: lastAddedBy(events), desired });
    for (const l of remove) gh('api', '-X', 'DELETE', `repos/${repo}/issues/${pr.number}/labels/${encodeURIComponent(l)}`, '--silent');
    if (add.length) gh('api', '-X', 'POST', `repos/${repo}/issues/${pr.number}/labels`, ...add.flatMap((l) => ['-f', `labels[]=${l}`]), '--silent');
    console.log(`Wanted: ${desired.labels.join(', ') || '(none)'}. Added: ${add.join(', ') || '-'}. Removed: ${remove.join(', ') || '-'}.`);
    return 0;
  }

  throw new Error('Usage: pr-title.mjs check|labels');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e.message);
    process.exit(2);
  });
}
