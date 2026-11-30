#!/usr/bin/env node
/**
 * The release workflows' git and file steps (the rules are pure functions in lib.mjs).
 *
 *   node scripts/release/cli.mjs prepare [--bump auto|patch|minor|major] [--version X.Y.Z]
 *     Bumps app/app.config.ts (version, versionCode + 1) and prepends CHANGELOG.md. Writes the
 *     notes to $RUNNER_TEMP/release-notes.md (or ./release-notes.md) and, in Actions, outputs.
 *   node scripts/release/cli.mjs check-publish --mode push|dispatch [--subject "<head subject>"]
 *     Decides whether HEAD is a release to publish, and refuses an inconsistent one.
 *   node scripts/release/cli.mjs notes --version X.Y.Z
 *     Prints that version's CHANGELOG section.
 *
 * Run from the repository root with full history and tags (actions/checkout fetch-depth: 0).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  compareVersions,
  latestTag,
  nextVersion,
  notesFor,
  prependChangelog,
  readAppConfig,
  releaseSubjectVersion,
  renderNotes,
  writeAppConfig,
} from './lib.mjs';

const APP_CONFIG = 'app/app.config.ts';
const CHANGELOG = 'CHANGELOG.md';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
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

function prepare() {
  const tags = git('tag', '--list', 'v*').split('\n').filter(Boolean);
  const tag = latestTag(tags);
  // No release tag yet: start after the commit that last set the version (the last hand-made APK)
  const base = tag ?? (git('log', '-1', '--format=%H', '-G', "^[[:space:]]*version:[[:space:]]*'", '--', APP_CONFIG) || null);
  const range = base ? `${base}..HEAD` : 'HEAD';
  const subjects = git('log', '--first-parent', '--format=%s', range).split('\n').filter(Boolean);
  if (!subjects.length) fail(`No commits since ${base}: nothing to release.`);

  const src = fs.readFileSync(APP_CONFIG, 'utf8');
  const current = readAppConfig(src);
  if (tag && compareVersions(current.version, tag.slice(1)) < 0) fail(`app.config version ${current.version} is lower than the latest tag ${tag}.`);
  let next;
  try {
    next = nextVersion({ current: current.version, bump: arg('bump') || 'auto', override: arg('version') || undefined, subjects });
  } catch (e) {
    fail(e.message);
  }
  if (tagExists(`v${next.version}`)) fail(`Tag v${next.version} already exists.`);
  const versionCode = current.versionCode + 1;

  fs.writeFileSync(APP_CONFIG, writeAppConfig(src, { version: next.version, versionCode }));
  const date = new Date().toISOString().slice(0, 10);
  const section = renderNotes({ version: next.version, date, subjects });
  const existing = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8') : '';
  if (notesFor(existing, next.version) !== null) fail(`${CHANGELOG} already has a v${next.version} section.`);
  fs.writeFileSync(CHANGELOG, prependChangelog(existing, section));
  const notesFile = path.join(process.env.RUNNER_TEMP || '.', 'release-notes.md');
  fs.writeFileSync(notesFile, section);

  console.log(`${current.version} (${current.versionCode}) → ${next.version} (${versionCode}), bump ${next.bump}, ${subjects.length} commits since ${tag ?? base ?? 'the first commit'}`);
  output({ version: next.version, version_code: versionCode, bump: next.bump, notes_file: notesFile });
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

  const tag = `v${head.version}`;
  if (tagExists(tag)) fail(`Tag ${tag} already exists: this version is released. Prepare a new one.`);
  const last = latestTag(git('tag', '--list', 'v*').split('\n').filter(Boolean));
  if (last) {
    const previous = configAt(last);
    if (compareVersions(head.version, last.slice(1)) <= 0) fail(`Version ${head.version} is not higher than the latest tag ${last}.`);
    if (head.versionCode <= previous.versionCode) fail(`versionCode ${head.versionCode} is not higher than ${last}'s ${previous.versionCode}.`);
  }
  const notes = fs.existsSync(CHANGELOG) ? notesFor(fs.readFileSync(CHANGELOG, 'utf8'), head.version) : null;
  if (notes === null) fail(`${CHANGELOG} has no v${head.version} section: run release-prepare.`);
  console.log(`Publishing ${tag} (versionCode ${head.versionCode})${last ? `; latest tag ${last}` : '; first tag'}`);
  output({ release: 'true', version: head.version, version_code: head.versionCode, tag });
}

function notes() {
  const version = arg('version');
  const text = fs.existsSync(CHANGELOG) ? notesFor(fs.readFileSync(CHANGELOG, 'utf8'), version) : null;
  if (text === null) fail(`${CHANGELOG} has no v${version} section.`);
  process.stdout.write(`${text}\n`);
}

const commands = { prepare, 'check-publish': checkPublish, notes };
const command = commands[process.argv[2]];
if (!command) fail(`Usage: cli.mjs ${Object.keys(commands).join('|')} [options]`);
command();
