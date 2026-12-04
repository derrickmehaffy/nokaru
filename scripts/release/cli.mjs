#!/usr/bin/env node
/**
 * The release workflows' git, gh and file steps (the rules are pure functions in lib.mjs).
 * docs/release-github.md describes the flow: cut a release branch, review it, publish its exact
 * head, merge it back into main.
 *
 *   node scripts/release/cli.mjs prepare [--bump auto|patch|minor|major] [--version X.Y.Z]
 *       [--repo owner/name] [--pr-data file.json | --offline]
 *     On main: reads the PRs squash-merged since the last release tag (titles, labels and
 *     milestones through `gh`, which needs GH_TOKEN), sets app/app.config.ts version and the
 *     derived versionCode, and adds the draft CHANGELOG.md section. The workflow then commits
 *     that to release/vX.Y.Z. Writes the section to $RUNNER_TEMP/release-notes.md and outputs
 *     the PR numbers for the milestone. --offline: commit subjects only; --pr-data:
 *     {"<N>": {title, labels, milestone}}.
 *   node scripts/release/cli.mjs check-publish --version X.Y.Z [--branch <ref>] [--repo owner/name]
 *       [--gates-data file.json]
 *     Resolves the release branch (default origin/release/vX.Y.Z) to its exact sha and refuses
 *     anything inconsistent there, then checks the GitHub gates (required checks from GitHub
 *     Actions green on the sha; the release PR's latest QA verdict, from an owner, member or
 *     collaborator, is "QA: APPROVED <full sha>" for that sha). --gates-data: {checkRuns, comments}.
 *   node scripts/release/cli.mjs notes --version X.Y.Z [--ref <sha>]
 *     Prints that version's CHANGELOG section (the GitHub Release body), from <ref> if given.
 *
 * Run from the repository root with full history and tags (actions/checkout fetch-depth: 0).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  classify,
  compareLink,
  compareVersions,
  isReleaseTag,
  isReleaseVersion,
  latestTag,
  nextRelease,
  notesFor,
  parseTitle,
  readAppConfig,
  releaseBranch,
  releaseGates,
  renderSection,
  updateChangelog,
  versionCodeFor,
  writeAppConfig,
} from './lib.mjs';

const APP_CONFIG = 'app/app.config.ts';
const CHANGELOG = 'CHANGELOG.md';

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const git = (...args) => run('git', args);
const gitOk = (...args) => {
  try {
    git(...args);
    return true;
  } catch {
    return false;
  }
};

const arg = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const flag = (name) => process.argv.includes(`--${name}`);

const output = (values) => {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
  for (const l of lines) console.log(l);
};

const fail = (message) => {
  // Messages can quote a QA comment: escape % CR LF so it can't start another workflow command (SEC-074)
  const safe = String(message).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.error(process.env.GITHUB_ACTIONS ? `::error::${safe}` : `error: ${message}`);
  process.exit(1);
};

const tagExists = (tag) => gitOk('rev-parse', '--verify', '--quiet', `refs/tags/${tag}`);
const configAt = (ref) => readAppConfig(git('show', `${ref}:${APP_CONFIG}`));
const releaseTags = () => git('tag', '--list', 'v*').split('\n').filter(Boolean);
const repoName = () => arg('repo') || process.env.GITHUB_REPOSITORY || fail('--repo owner/name (or GITHUB_REPOSITORY) is needed');

/** Each squash commit since `base` as { title, labels, milestone, pr }, from the PR when there is one. */
const mergedPrs = (subjects, repo) => {
  const data = arg('pr-data') ? JSON.parse(fs.readFileSync(arg('pr-data'), 'utf8')) : null;
  return subjects.map((subject) => {
    const { pr } = parseTitle(subject);
    if (pr === null || flag('offline')) return { title: subject, labels: [], milestone: null, pr };
    if (data) return { title: data[pr]?.title ?? subject, labels: data[pr]?.labels ?? [], milestone: data[pr]?.milestone ?? null, pr };
    let view;
    try {
      view = JSON.parse(run('gh', ['pr', 'view', String(pr), '--repo', repo, '--json', 'title,labels,state,milestone']));
    } catch {
      view = null;
    }
    // The (#N) may name an issue or an unmerged PR: then the subject stands, with no labels
    if (!view || view.state !== 'MERGED') return { title: subject, labels: [], milestone: null, pr };
    return { title: view.title, labels: view.labels.map((l) => l.name), milestone: view.milestone?.title ?? null, pr };
  });
};

function prepare() {
  const repo = repoName();
  const tag = latestTag(releaseTags());
  // No release tag yet: start after the commit that last set the version (the last hand-made APK)
  const base = tag ?? (git('log', '-1', '--format=%H', '-G', "^[[:space:]]*version:[[:space:]]*'", '--', APP_CONFIG) || null);
  const subjects = git('log', '--first-parent', '--format=%s', base ? `${base}..HEAD` : 'HEAD').split('\n').filter(Boolean);
  if (!subjects.length) fail(`Nothing to release: no commits since ${base}.`);

  const src = fs.readFileSync(APP_CONFIG, 'utf8');
  const current = readAppConfig(src);
  if (!isReleaseVersion(current.version)) fail(`app.config version ${current.version} is not MAJOR.MINOR.PATCH.`);
  if (tag && compareVersions(current.version, tag.slice(1)) < 0) {
    fail(`app.config version ${current.version} is lower than the latest tag ${tag}: merge release/${tag} back into main first.`);
  }

  // A PR already on a released milestone shipped in that release (a fix cherry-picked into it):
  // it isn't new here, even though its main commit is after the tag
  const all = mergedPrs(subjects, repo);
  const shipped = all.filter((p) => p.milestone && isReleaseTag(p.milestone) && tagExists(p.milestone));
  if (shipped.length) console.log(`Already released, left out: ${shipped.map((p) => `#${p.pr} (${p.milestone})`).join(', ')}`);
  const items = all.filter((p) => !shipped.includes(p)).map(classify);
  let next;
  try {
    next = nextRelease({
      current: current.version,
      currentCode: Math.max(current.versionCode, tag ? configAt(tag).versionCode : 0),
      bump: arg('bump') || 'auto',
      override: arg('version') || undefined,
      items,
    });
  } catch (e) {
    fail(e.message);
  }
  if (tagExists(`v${next.version}`)) fail(`Tag v${next.version} already exists.`);
  const existing = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8') : '';
  if (notesFor(existing, next.version) !== null) fail(`${CHANGELOG} already has a [${next.version}] section.`);

  fs.writeFileSync(APP_CONFIG, writeAppConfig(src, { version: next.version, versionCode: next.versionCode }));
  const section = renderSection({ version: next.version, date: new Date().toISOString().slice(0, 10), items });
  fs.writeFileSync(CHANGELOG, updateChangelog(existing, { section, link: compareLink({ repo, version: next.version, previousTag: tag }) }));
  const notesFile = path.join(process.env.RUNNER_TEMP || '.', 'release-notes.md');
  fs.writeFileSync(notesFile, section);

  const included = items.filter((i) => !i.skip).length;
  console.log(
    `${current.version} (${current.versionCode}) → ${next.version} (${next.versionCode}); bump ${next.bump} (the PRs ask for ${next.auto}); ` +
      `${included} of ${items.length} commits in the notes, since ${tag ?? base ?? 'the first commit'}`,
  );
  // Every PR in the range (skipped ones too) goes on the release's milestone
  const prs = [...new Set(items.map((i) => i.pr).filter((n) => n !== null))].sort((a, b) => a - b);
  output({ version: next.version, version_code: next.versionCode, bump: next.bump, notes_file: notesFile, branch: releaseBranch(next.version), prs: prs.join(' ') });
}

/** The required checks on `sha` and the release PR's comments, from GitHub (or --gates-data). */
const gatesData = (repo, branch, sha) => {
  if (arg('gates-data')) return JSON.parse(fs.readFileSync(arg('gates-data'), 'utf8'));
  const checkRuns = JSON.parse(run('gh', ['api', '--paginate', `repos/${repo}/commits/${sha}/check-runs?per_page=100`, '--jq', '[.check_runs[] | {name, status, conclusion, startedAt: .started_at, app: .app.slug}]']).replace(/\]\s*\[/g, ','));
  const prs = JSON.parse(run('gh', ['pr', 'list', '--repo', repo, '--head', branch, '--base', 'main', '--state', 'open', '--json', 'number']));
  if (prs.length !== 1) return { checkRuns, comments: [], pr: null, prProblem: `Expected one open PR from ${branch} into main, found ${prs.length}.` };
  const pr = prs[0].number;
  const comments = JSON.parse(run('gh', ['api', '--paginate', `repos/${repo}/issues/${pr}/comments?per_page=100`, '--jq', '[.[] | {body, createdAt: .created_at, updatedAt: .updated_at, association: .author_association}]']).replace(/\]\s*\[/g, ','));
  return { checkRuns, comments, pr };
};

function checkPublish() {
  const version = arg('version');
  if (!isReleaseVersion(version ?? '')) fail(`--version must be MAJOR.MINOR.PATCH (SemVer, no prerelease), not ${version}.`);
  const branch = releaseBranch(version);
  const ref = arg('branch') || `origin/${branch}`;
  if (!gitOk('rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) fail(`There is no ${branch} branch: run release-prepare.`);
  // The exact commit to build, sign and tag: the release branch's head right now
  const sha = git('rev-parse', `${ref}^{commit}`);
  const tag = `v${version}`;

  const at = configAt(sha);
  if (at.version !== version) fail(`app.config on ${branch} (${sha.slice(0, 7)}) is ${at.version}, not ${version}.`);
  let expectedCode;
  try {
    expectedCode = versionCodeFor(version);
  } catch (e) {
    fail(e.message);
  }
  if (at.versionCode !== expectedCode) fail(`versionCode on ${branch} is ${at.versionCode}; ${version} needs ${expectedCode} (MAJOR*10000 + MINOR*100 + PATCH).`);
  if (tagExists(tag)) fail(`Tag ${tag} already exists: this version is released.`);
  const last = latestTag(releaseTags());
  if (last) {
    if (compareVersions(version, last.slice(1)) <= 0) fail(`Version ${version} is not higher than the latest tag ${last}.`);
    const previous = configAt(last);
    if (at.versionCode <= previous.versionCode) fail(`versionCode ${at.versionCode} is not higher than ${last}'s ${previous.versionCode}.`);
  }
  const changelog = gitOk('cat-file', '-e', `${sha}:${CHANGELOG}`) ? git('show', `${sha}:${CHANGELOG}`) : '';
  if (!notesFor(changelog, version)) fail(`${CHANGELOG} on ${branch} has no [${version}] section with notes.`);

  const repo = repoName();
  const gates = gatesData(repo, branch, sha);
  const problems = [
    ...(gates.prProblem ? [gates.prProblem] : []),
    ...releaseGates({ checkRuns: gates.checkRuns, comments: gates.comments, sha }),
  ];
  if (problems.length) fail(`Not ready to publish ${tag} (${sha.slice(0, 7)}):\n - ${problems.join('\n - ')}`);

  console.log(`Publishing ${tag} from ${branch} at ${sha} (versionCode ${at.versionCode})${last ? `; latest tag ${last}` : '; the first tag'}`);
  output({ version, version_code: at.versionCode, tag, sha, branch, pr: gates.pr ?? '' });
}

function notes() {
  const version = arg('version');
  const ref = arg('ref');
  const text = ref ? (gitOk('cat-file', '-e', `${ref}:${CHANGELOG}`) ? git('show', `${ref}:${CHANGELOG}`) : '') : fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8') : '';
  const section = notesFor(text, version);
  if (!section) fail(`${CHANGELOG} has no [${version}] section.`);
  process.stdout.write(`${section}\n`);
}

const commands = { prepare, 'check-publish': checkPublish, notes };
const command = commands[process.argv[2]];
if (!command) fail(`Usage: cli.mjs ${Object.keys(commands).join('|')} [options]`);
command();
