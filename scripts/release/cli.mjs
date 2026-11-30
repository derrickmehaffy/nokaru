#!/usr/bin/env node
/**
 * The release workflows' git, gh and file steps (the rules are pure functions in lib.mjs).
 *
 *   node scripts/release/cli.mjs prepare [--bump auto|patch|minor|major] [--version X.Y.Z]
 *       [--repo owner/name] [--pr-data file.json | --offline]
 *     Reads the PRs squash-merged since the last release (titles and labels through `gh`, which
 *     needs GH_TOKEN), sets app/app.config.ts version and the derived versionCode, and adds the
 *     draft section to CHANGELOG.md. Writes the section to $RUNNER_TEMP/release-notes.md, and
 *     outputs the merged PR numbers (`prs`) for the milestone.
 *     --offline uses the commit subjects only (no labels); --pr-data reads {"<N>": {title, labels}}.
 *   node scripts/release/cli.mjs check-publish --mode push|dispatch [--subject "<head subject>"]
 *     Decides whether HEAD is a release to publish, and refuses an inconsistent one.
 *   node scripts/release/cli.mjs notes --version X.Y.Z
 *     Prints that version's CHANGELOG section (the GitHub Release body).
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
  isReleaseVersion,
  latestTag,
  nextRelease,
  notesFor,
  parseTitle,
  readAppConfig,
  releaseSubjectVersion,
  renderSection,
  updateChangelog,
  versionCodeFor,
  writeAppConfig,
} from './lib.mjs';

const APP_CONFIG = 'app/app.config.ts';
const CHANGELOG = 'CHANGELOG.md';

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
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
  console.error(process.env.GITHUB_ACTIONS ? `::error::${message}` : `error: ${message}`);
  process.exit(1);
};

const tagExists = (tag) => gitOk('rev-parse', '--verify', '--quiet', `refs/tags/${tag}`);
const configAt = (ref) => readAppConfig(git('show', `${ref}:${APP_CONFIG}`));
const releaseTags = () => git('tag', '--list', 'v*').split('\n').filter(Boolean);
const repoName = () => arg('repo') || process.env.GITHUB_REPOSITORY || fail('--repo owner/name (or GITHUB_REPOSITORY) is needed');

/** Each squash commit since `base` as { title, labels, pr }, from the PR when there is one. */
const mergedPrs = (subjects, repo) => {
  const data = arg('pr-data') ? JSON.parse(fs.readFileSync(arg('pr-data'), 'utf8')) : null;
  return subjects.map((subject) => {
    const { pr } = parseTitle(subject);
    if (pr === null || flag('offline')) return { title: subject, labels: [], pr };
    if (data) return { title: data[pr]?.title ?? subject, labels: data[pr]?.labels ?? [], pr };
    let view;
    try {
      view = JSON.parse(run('gh', ['pr', 'view', String(pr), '--repo', repo, '--json', 'title,labels,state']));
    } catch {
      view = null;
    }
    // The (#N) may name an issue or an unmerged PR: then the subject stands, with no labels
    if (!view || view.state !== 'MERGED') return { title: subject, labels: [], pr };
    return { title: view.title, labels: view.labels.map((l) => l.name), pr };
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
  if (tag && compareVersions(current.version, tag.slice(1)) < 0) fail(`app.config version ${current.version} is lower than the latest tag ${tag}.`);

  const items = mergedPrs(subjects, repo).map(classify);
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
  // Every PR merged since the last release (skipped ones too) goes on the release's milestone
  const prs = [...new Set(items.map((i) => i.pr).filter((n) => n !== null))].sort((a, b) => a - b);
  output({ version: next.version, version_code: next.versionCode, bump: next.bump, notes_file: notesFile, prs: prs.join(' ') });
}

function checkPublish() {
  const mode = arg('mode');
  if (mode !== 'push' && mode !== 'dispatch') fail('--mode must be push or dispatch');
  const head = configAt('HEAD');

  if (mode === 'push') {
    const subjectVersion = releaseSubjectVersion(arg('subject') ?? '');
    if (subjectVersion === null) {
      console.log('HEAD is not a release commit: nothing to publish.');
      return output({ release: 'false' });
    }
    if (subjectVersion !== head.version) fail(`The commit says v${subjectVersion} but app.config version is ${head.version}.`);
    if (gitOk('rev-parse', '--verify', '--quiet', 'HEAD^') && configAt('HEAD^').version === head.version) {
      fail(`app.config version did not change in this commit (still ${head.version}).`);
    }
  }

  if (!isReleaseVersion(head.version)) fail(`app.config version ${head.version} is not MAJOR.MINOR.PATCH (SemVer, no prerelease).`);
  let expectedCode;
  try {
    expectedCode = versionCodeFor(head.version);
  } catch (e) {
    fail(e.message);
  }
  if (head.versionCode !== expectedCode) fail(`versionCode is ${head.versionCode}; ${head.version} needs ${expectedCode} (MAJOR*10000 + MINOR*100 + PATCH).`);

  const tag = `v${head.version}`;
  if (tagExists(tag)) fail(`Tag ${tag} already exists: this version is released. Prepare a new one.`);
  const last = latestTag(releaseTags());
  if (last) {
    const previous = configAt(last);
    if (compareVersions(head.version, last.slice(1)) <= 0) fail(`Version ${head.version} is not higher than the latest tag ${last}.`);
    if (head.versionCode <= previous.versionCode) fail(`versionCode ${head.versionCode} is not higher than ${last}'s ${previous.versionCode}.`);
  }
  const notes = fs.existsSync(CHANGELOG) ? notesFor(fs.readFileSync(CHANGELOG, 'utf8'), head.version) : null;
  if (!notes) fail(`${CHANGELOG} has no [${head.version}] section with notes: run release-prepare.`);
  console.log(`Publishing ${tag} (versionCode ${head.versionCode})${last ? `; latest tag ${last}` : '; the first tag'}`);
  output({ release: 'true', version: head.version, version_code: head.versionCode, tag });
}

function notes() {
  const version = arg('version');
  const text = fs.existsSync(CHANGELOG) ? notesFor(fs.readFileSync(CHANGELOG, 'utf8'), version) : null;
  if (!text) fail(`${CHANGELOG} has no [${version}] section.`);
  process.stdout.write(`${text}\n`);
}

const commands = { prepare, 'check-publish': checkPublish, notes };
const command = commands[process.argv[2]];
if (!command) fail(`Usage: cli.mjs ${Object.keys(commands).join('|')} [options]`);
command();
