/**
 * Release helpers: pure functions, no I/O (cli.mjs does the git and file work). Tested by
 * release.test.mjs. The rules are documented in docs/release-github.md: keep the two in step.
 */

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const BUMPS = ['patch', 'minor', 'major'];

/** Types left out of the notes; they never raise the bump above patch. */
export const EXCLUDED_TYPES = ['docs', 'chore', 'ci', 'release'];

export const GROUPS = ['Features', 'Fixes', 'Server', 'Other'];

export const parseVersion = (v) => {
  const m = SEMVER.exec(String(v).trim());
  if (!m) throw new Error(`Not an X.Y.Z version: ${v}`);
  return m.slice(1).map(Number);
};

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

/**
 * One squash-merge subject: `type(scope)!: title (#N)`. The type is any word or words before the
 * first colon (case-insensitive, `Server:` is `server`); no colon means no type.
 */
export const parseSubject = (subject) => {
  const s = subject.trim();
  const pr = /\s\(#(\d+)\)$/.exec(s);
  const title = pr ? s.slice(0, pr.index) : s;
  const m = /^([A-Za-z][\w-]*)(?:\(([^)]*)\))?(!)?:\s+/.exec(title);
  return {
    subject: s,
    title,
    pr: pr ? Number(pr[1]) : null,
    type: m ? m[1].toLowerCase() : null,
    scope: m && m[2] ? m[2].toLowerCase() : null,
    breaking: Boolean(m && m[3]) || /\bBREAKING\b/.test(s),
  };
};

/**
 * What one commit does to the release:
 * - excluded (docs, chore, ci, release): not in the notes, patch at most;
 * - breaking (`!` before the colon, or BREAKING anywhere): major;
 * - feat, app, server: minor; fix: patch; anything else (shared, site, no prefix…): patch;
 * - group: Server when the type or scope is `server`, else Features (feat, app), Fixes (fix) or
 *   Other.
 */
export const classify = (subject) => {
  const c = parseSubject(subject);
  const excluded = c.type !== null && EXCLUDED_TYPES.includes(c.type);
  let bump = 'patch';
  if (!excluded && (c.type === 'feat' || c.type === 'app' || c.type === 'server')) bump = 'minor';
  if (!excluded && c.breaking) bump = 'major';
  let group = 'Other';
  if (c.type === 'server' || c.scope === 'server') group = 'Server';
  else if (c.type === 'feat' || c.type === 'app') group = 'Features';
  else if (c.type === 'fix') group = 'Fixes';
  return { ...c, excluded, bump, group };
};

/** The bump for a set of subjects: the largest one any of them asks for; patch when there are none. */
export const autoBump = (subjects) =>
  subjects.map(classify).reduce((acc, c) => (BUMPS.indexOf(c.bump) > BUMPS.indexOf(acc) ? c.bump : acc), 'patch');

/**
 * The next version: an explicit `override` (must be X.Y.Z and higher than `current`), else
 * `current` bumped by `bump` (`auto` → {@link autoBump} of the subjects).
 */
export const nextVersion = ({ current, bump = 'auto', override, subjects = [] }) => {
  if (override) {
    parseVersion(override);
    if (compareVersions(override, current) <= 0) throw new Error(`version ${override} is not higher than ${current}`);
    return { version: override, bump: 'override' };
  }
  const chosen = bump === 'auto' ? autoBump(subjects) : bump;
  if (!BUMPS.includes(chosen)) throw new Error(`bump must be auto, patch, minor or major, not ${bump}`);
  return { version: bumpVersion(current, chosen), bump: chosen };
};

/** The CHANGELOG section for a release: `## vX.Y.Z (date)`, then the groups that have entries. */
export const renderNotes = ({ version, date, subjects }) => {
  const entries = subjects.map(classify).filter((c) => !c.excluded);
  const lines = [`## v${version} (${date})`, ''];
  if (!entries.length) lines.push('No user-facing changes.', '');
  for (const group of GROUPS) {
    const inGroup = entries.filter((c) => c.group === group);
    if (!inGroup.length) continue;
    lines.push(`### ${group}`, '');
    for (const c of inGroup) lines.push(`- ${c.title}${c.pr ? ` (#${c.pr})` : ''}`);
    lines.push('');
  }
  return lines.join('\n');
};

const HEADER = '# Changelog\n\nRelease notes for the Nokaru Android app, newest first (written by release-prepare).\n';

/** The changelog with `section` added first (creating the file's header when it is new). */
export const prependChangelog = (existing, section) => {
  const body = (existing ?? '').trim();
  if (!body) return `${HEADER}\n${section.trimEnd()}\n`;
  const at = body.indexOf('\n## ');
  if (body.startsWith('## ')) return `${section.trimEnd()}\n\n${body}\n`;
  if (at === -1) return `${body}\n\n${section.trimEnd()}\n`;
  return `${body.slice(0, at + 1)}\n${section.trimEnd()}\n\n${body.slice(at + 1)}\n`;
};

/** The body of `## vX.Y.Z` in a changelog (without its heading), or null. */
export const notesFor = (changelog, version) => {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l === `## v${version}` || l.startsWith(`## v${version} `));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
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

/** The version in a release squash subject `release: vX.Y.Z` or `release: vX.Y.Z (#N)`, or null. */
export const releaseSubjectVersion = (subject) => {
  const m = /^release: v(\d+\.\d+\.\d+)(?: \(#\d+\))?$/.exec(String(subject).split('\n')[0].trim());
  return m ? m[1] : null;
};

/** The highest `vX.Y.Z` tag name in a list, or null. */
export const latestTag = (tags) =>
  tags
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => compareVersions(a.slice(1), b.slice(1)))
    .pop() ?? null;
