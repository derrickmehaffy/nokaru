/**
 * Release rules as pure functions, with no I/O (cli.mjs does the git, gh and file work). Tested by
 * release.test.mjs. docs/release-github.md describes the same rules: keep the two in step.
 */

/** The official SemVer 2.0.0 regex (semver.org), numbered capture groups. */
export const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const BUMPS = ['patch', 'minor', 'major'];

/** Keep a Changelog sections, in the order they appear in a release. */
export const SECTIONS = ['Breaking', 'Added', 'Changed', 'Fixed', 'Security', 'Removed'];

/**
 * Conventional Commits types (CONTRIBUTING.md, .github/scripts/pr-title.mjs) that stay out of the
 * notes and the bump when no label says otherwise: the same list pr-labels marks changelog:skip,
 * plus `release` (the release PR itself).
 */
export const SKIP_TYPES = ['docs', 'test', 'ci', 'chore', 'build', 'refactor', 'release'];
/**
 * Types that are a new user-visible feature when no label says otherwise: `feat`, and for the
 * history on main before Conventional Commits, the old scope-as-type `app:` and `server:`.
 */
export const MINOR_TYPES = ['feat', 'app', 'server'];
const FIX_TYPES = ['fix'];
/** A merge commit's subject (a release branch merged back into main, or a branch merge). */
const MERGE_COMMIT = /^Merge (pull request #\d+|branch |remote-tracking branch )/;
const REMOVE_TYPES = ['revert'];

/**
 * `[major, minor, patch]` for a strict release version: SemVer 2.0.0, and for now no prerelease and
 * no build metadata. Throws otherwise.
 */
export const parseVersion = (v) => {
  const m = SEMVER_RE.exec(String(v));
  if (!m) throw new Error(`Not a SemVer 2.0.0 version: ${v}`);
  if (m[4] !== undefined || m[5] !== undefined) throw new Error(`Prereleases and build metadata are not allowed: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
};

export const isReleaseVersion = (v) => {
  try {
    parseVersion(v);
    return true;
  } catch {
    return false;
  }
};

/** A release tag is `v` + a release version. */
export const isReleaseTag = (t) => typeof t === 'string' && t.startsWith('v') && isReleaseVersion(t.slice(1));

export const compareVersions = (a, b) => {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

export const bumpVersion = (version, bump) => {
  const [maj, min, pat] = parseVersion(version);
  if (bump === 'major') return `${maj + 1}.0.0`;
  if (bump === 'minor') return `${maj}.${min + 1}.0`;
  if (bump === 'patch') return `${maj}.${min}.${pat + 1}`;
  throw new Error(`Unknown bump: ${bump}`);
};

/** Android versionCode from the version: MAJOR*10000 + MINOR*100 + PATCH (1.1.0 → 10100). */
export const versionCodeFor = (version) => {
  const [maj, min, pat] = parseVersion(version);
  if (min >= 100 || pat >= 100) throw new Error(`MINOR and PATCH must stay below 100 for the versionCode: ${version}`);
  return maj * 10000 + min * 100 + pat;
};

/** `type(scope)!: title (#N)`, case-insensitive type; a colon after a space is not a type. */
export const parseTitle = (raw) => {
  const s = String(raw).split('\n')[0].trim();
  const pr = /\s\(#(\d+)\)$/.exec(s);
  const title = pr ? s.slice(0, pr.index) : s;
  const m = /^([A-Za-z][\w-]*)(?:\(([^)]*)\))?(!)?:\s+/.exec(title);
  return {
    title,
    text: m ? title.slice(m[0].length) : title,
    pr: pr ? Number(pr[1]) : null,
    type: m ? m[1].toLowerCase() : null,
    scope: m && m[2] ? m[2].toLowerCase() : null,
    breaking: Boolean(m && m[3]),
  };
};

/**
 * Anything that looks like a security change is redacted in the notes, whatever else it is: the
 * `security` or `changelog:security` label, a `security`/`sec` type or scope, SEC-n or the word
 * "security" in the title. Better a plain fix filed as "Security hardening" than a vulnerability
 * described in public.
 */
const isSecurity = (p, names) =>
  names.includes('security') ||
  names.includes('changelog:security') ||
  ['security', 'sec'].includes(p.type) ||
  ['security', 'sec'].includes(p.scope) ||
  /\bSEC-\d+/i.test(p.title) ||
  /\bsecurity\b/i.test(p.title);

const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * One merged PR's place in the release. Labels (set by pr-labels from the title, or by hand) win
 * over the title:
 * - `changelog:skip` or `release` leaves it out; `semver:major|minor|patch` sets its bump (the
 *   highest, if several); `security` puts it under Security.
 * - Without a semver label, the title (Conventional Commits; older subjects too): SKIP_TYPES are
 *   left out; `!` before the colon is major; feat (and the old app:, server:) is minor; anything
 *   else (fix, perf, revert, old prefixes, none) is patch.
 * - Section: anything security (see isSecurity) → Security, before everything else; major →
 *   Breaking; revert → Removed; minor → Added; fix → Fixed; else (perf…) Changed.
 * Security entries never say more than "Security hardening", whatever their bump.
 */
export const classify = ({ title, labels = [], pr = null }) => {
  const p = parseTitle(title);
  const number = pr ?? p.pr;
  const names = labels.map((l) => String(typeof l === 'string' ? l : l.name).toLowerCase());
  const semver = BUMPS.filter((b) => names.includes(`semver:${b}`)).pop() ?? null;
  const skip =
    names.includes('changelog:skip') ||
    names.includes('release') ||
    MERGE_COMMIT.test(p.title) || // the merge-back of a release branch, or any other merge commit
    (semver === null && p.type !== null && SKIP_TYPES.includes(p.type));
  let bump = semver;
  if (bump === null) bump = p.breaking ? 'major' : MINOR_TYPES.includes(p.type) ? 'minor' : 'patch';

  // Security first, so a breaking security change is still redacted (its bump stays major)
  let section;
  if (isSecurity(p, names)) section = 'Security';
  else if (bump === 'major') section = 'Breaking';
  else if (REMOVE_TYPES.includes(p.type)) section = 'Removed';
  else if (bump === 'minor') section = 'Added';
  else if (FIX_TYPES.includes(p.type)) section = 'Fixed';
  else section = 'Changed';
  const text = section === 'Security' ? 'Security hardening' : capitalize(p.text);
  return { title: p.title, pr: number, skip, bump, section, text };
};

/** The highest bump among the included PRs, or null when there are none (nothing to release). */
export const releaseBump = (items) =>
  items.filter((i) => !i.skip).reduce((acc, i) => (acc === null || BUMPS.indexOf(i.bump) > BUMPS.indexOf(acc) ? i.bump : acc), null);

/**
 * The next release: refuses when nothing but skipped PRs came in. `bump` auto (the highest of the
 * PRs) or an explicit one; or an explicit `override` version. The versionCode is derived and must
 * exceed `currentCode`.
 */
export const nextRelease = ({ current, currentCode, bump = 'auto', override, items }) => {
  const auto = releaseBump(items);
  if (auto === null) throw new Error('Nothing to release: only docs, test, ci, chore, build, refactor or changelog:skip changes since the last release.');
  let version;
  let chosen;
  if (override) {
    parseVersion(override);
    if (compareVersions(override, current) <= 0) throw new Error(`version ${override} is not higher than ${current}`);
    [version, chosen] = [override, 'override'];
  } else {
    chosen = bump === 'auto' ? auto : bump;
    if (!BUMPS.includes(chosen)) throw new Error(`bump must be auto, patch, minor or major, not ${bump}`);
    version = bumpVersion(current, chosen);
  }
  const versionCode = versionCodeFor(version);
  if (versionCode <= currentCode) throw new Error(`versionCode ${versionCode} (${version}) is not higher than the current ${currentCode}`);
  return { version, versionCode, bump: chosen, auto };
};

/** The release's CHANGELOG section (Keep a Changelog 1.1.0): heading, then non-empty sections. */
export const renderSection = ({ version, date, items }) => {
  const included = items.filter((i) => !i.skip);
  const lines = [`## [${version}] - ${date}`];
  for (const section of SECTIONS) {
    const inSection = included.filter((i) => i.section === section);
    if (!inSection.length) continue;
    lines.push('', `### ${section}`, '');
    for (const i of inSection) lines.push(`- ${i.text}${i.pr ? ` (#${i.pr})` : ''}`);
  }
  return `${lines.join('\n')}\n`;
};

export const CHANGELOG_HEADER = `# Changelog

All notable changes to the Nokaru Android app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
`;

const LINK_DEF = /^\[[^\]]+\]: \S+/;

/** The compare link for a release: from the previous tag, or the release page for the first one. */
export const compareLink = ({ repo, version, previousTag }) =>
  previousTag
    ? `[${version}]: https://github.com/${repo}/compare/${previousTag}...v${version}`
    : `[${version}]: https://github.com/${repo}/releases/tag/v${version}`;

/** The changelog with the new section first and its link first in the link block at the bottom. */
export const updateChangelog = (existing, { section, link }) => {
  const lines = (existing && existing.trim() ? existing.trimEnd() : CHANGELOG_HEADER.trimEnd()).split('\n');
  let linkStart = lines.length;
  while (linkStart > 0 && (LINK_DEF.test(lines[linkStart - 1]) || lines[linkStart - 1] === '')) linkStart--;
  while (linkStart < lines.length && lines[linkStart] === '') linkStart++;
  const body = lines.slice(0, linkStart);
  const links = lines.slice(linkStart).filter((l) => LINK_DEF.test(l));
  while (body.length && body[body.length - 1] === '') body.pop();
  const firstRelease = body.findIndex((l) => l.startsWith('## '));
  const before = firstRelease === -1 ? body : body.slice(0, firstRelease);
  const after = firstRelease === -1 ? [] : body.slice(firstRelease);
  while (before.length && before[before.length - 1] === '') before.pop();
  const out = [...before, '', section.trimEnd(), ...(after.length ? ['', ...after] : []), '', link, ...links];
  return `${out.join('\n')}\n`;
};

/** The body of `## [X.Y.Z]` (without its heading), stopping at the next release or the links. */
export const notesFor = (changelog, version) => {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l === `## [${version}]` || l.startsWith(`## [${version}] `));
  if (start === -1) return null;
  const out = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith('## ') || LINK_DEF.test(l)) break;
    out.push(l);
  }
  return out.join('\n').trim();
};

const VERSION_LINE = /^([ \t]*version:[ \t]*')([^']*)(',?[ \t]*)$/gm;
const CODE_LINE = /^([ \t]*versionCode:[ \t]*)(\d+)(,?[ \t]*)$/gm;

const only = (src, re, what) => {
  const all = [...src.matchAll(re)];
  if (all.length !== 1) throw new Error(`app.config.ts: expected exactly one ${what} line, found ${all.length}`);
  return all[0];
};

/** `version` and `android.versionCode` from app/app.config.ts source text. */
export const readAppConfig = (src) => ({
  version: only(src, VERSION_LINE, "version: 'X.Y.Z'")[2],
  versionCode: Number(only(src, CODE_LINE, 'versionCode: N')[2]),
});

/** The source with `version` and `versionCode` replaced (each must appear exactly once). */
export const writeAppConfig = (src, { version, versionCode }) => {
  parseVersion(version);
  if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error(`Bad versionCode: ${versionCode}`);
  only(src, VERSION_LINE, "version: 'X.Y.Z'");
  only(src, CODE_LINE, 'versionCode: N');
  return src.replace(VERSION_LINE, `$1${version}$3`).replace(CODE_LINE, `$1${versionCode}$3`);
};

/** The release branch for a version: `release/vX.Y.Z`. */
export const releaseBranch = (version) => {
  parseVersion(version);
  return `release/v${version}`;
};

/** The checks branch protection requires on main; a release sha must have both green. */
export const REQUIRED_CHECKS = ['app-checks', 'server-checks'];

/** Comment authors whose `QA:` verdicts count (the repository is public: anyone can comment). */
export const QA_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/**
 * The GitHub-side gates before publishing a release sha, as a list of problems (empty = go):
 * - every required check's latest run **from GitHub Actions** (`app: github-actions`) on that sha
 *   completed with success; a check run of the same name from another app doesn't count;
 * - the release PR's latest QA verdict (a comment whose first line starts with `QA:`, from an
 *   owner, member or collaborator) is `QA: APPROVED`, **names the sha** (its first 7 or more hex
 *   characters) in its first two lines, so an approval of another head never counts, and was not
 *   edited after it was posted. An edited latest verdict blocks, whatever it says (fail closed: an
 *   earlier verdict never takes its place). Post a new comment instead of editing.
 * `checkRuns`: [{ name, status, conclusion, startedAt, app }];
 * `comments`: [{ body, createdAt, updatedAt, association }].
 */
export const releaseGates = ({ checkRuns = [], comments = [], sha, required = REQUIRED_CHECKS }) => {
  const problems = [];
  for (const name of required) {
    const runs = checkRuns
      .filter((r) => r.name === name && r.app === 'github-actions')
      .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
    const latest = runs.pop();
    if (!latest) problems.push(`${name} has not run on this commit (from GitHub Actions).`);
    else if (latest.status !== 'completed') problems.push(`${name} is still ${latest.status}.`);
    else if (latest.conclusion !== 'success') problems.push(`${name} is ${latest.conclusion}.`);
  }
  const verdicts = comments
    .filter((c) => QA_ASSOCIATIONS.includes(c.association) && /^QA:/.test(String(c.body).trimStart()))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const verdict = verdicts.pop();
  if (!verdict) problems.push('The release PR has no QA verdict.');
  else {
    const lines = String(verdict.body).trimStart().split('\n');
    const first = lines[0].trim();
    const head = lines.slice(0, 2).join('\n');
    const named = (head.match(/\b[0-9a-f]{7,40}\b/g) ?? []).some((h) => String(sha ?? '').startsWith(h));
    if (verdict.updatedAt && verdict.updatedAt !== verdict.createdAt) {
      problems.push('The latest QA verdict was edited after it was posted: post a new verdict comment instead.');
    } else if (!/^QA: APPROVED\b/.test(first)) problems.push(`The latest QA verdict is "${first.slice(0, 60)}", not QA: APPROVED.`);
    else if (!named) problems.push(`The QA approval doesn't name this commit: it needs "QA: APPROVED ${String(sha ?? '').slice(0, 7)}" for the current head.`);
  }
  return problems;
};

/** The highest release tag (`vX.Y.Z`, strict SemVer) in a list, or null. */
export const latestTag = (tags) =>
  tags
    .map((t) => t.trim())
    .filter(isReleaseTag)
    .sort((a, b) => compareVersions(a.slice(1), b.slice(1)))
    .pop() ?? null;
