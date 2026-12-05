// Run: node --test 'scripts/release/*.test.mjs'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  classify,
  compareLink,
  isReleaseTag,
  isReleaseVersion,
  latestTag,
  nextRelease,
  notesFor,
  parseVersion,
  readAppConfig,
  releaseBump,
  releaseBranch,
  releaseGates,
  renderSection,
  updateChangelog,
  versionCodeFor,
  writeAppConfig,
} from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// Real squash subjects from main
const REAL = {
  app: 'app: daily steps from Health Connect, on Today and in the check-in (phase 2 PR 13) (#89)',
  server: 'server: never auto-open the admin; dev-only admin seed (SEED_DEV_ADMIN) (#91)',
  serverCaps: 'Server: one Cache-Control policy for /api (public only for anonymous recipe reads) (#63)',
  featApp: 'feat(app): Health Connect native setup (steps read) and privacy rationale (#56)',
  fixApp: 'fix(app): natural-key clashes keep the lower documentId on every device (#83)',
  fixServer: "fix(server): a workout session's gymId must be one of the user's own gyms (#65)",
  shared: 'shared: rolling steps baseline (check-in vectors v1.1); progressionByLoad runner; check-in research-match (#81)',
  plain: 'Progression by load: assisted takes help off, bodyweight and band never get a weight (shared #74 + #75 + app) (#76)',
  noType: 'DELETE /api/me: self-delete with a fresh password check (stacked on #38) (#40)',
  sec: 'URGENT SEC-001: trust 1 proxy hop by default (spoofed X-Forwarded-For bypassed rate limits) + admin-only hop counter (#24)',
  secApp: 'app: delete account; SEC-018/019 (blocked permissions, scheme-only navigation) (#51)',
  docs: 'docs(site): privacy profile line: the usual day is context only, not a target input (#48)',
  chore: 'chore(shared): the equipment generator names its in-repo source, and takes --src (#59)',
  ci: 'ci: release workflows (#93)',
  release: 'release: v1.2.0 (#94)',
};
const c = (title, labels = []) => classify({ title, labels });

describe('SemVer', () => {
  it('accepts MAJOR.MINOR.PATCH only', () => {
    for (const v of ['0.0.0', '1.1.0', '10.20.30', '1.99.99']) assert.ok(isReleaseVersion(v), v);
    for (const v of ['1.2', '1.2.3.4', '01.2.3', '1.02.3', '1.2.03', 'v1.2.3', ' 1.2.3', '1.2.3 ', '', 'a.b.c']) assert.ok(!isReleaseVersion(v), v);
  });

  it('refuses prereleases and build metadata, valid SemVer or not', () => {
    assert.throws(() => parseVersion('1.2.3-rc.1'), /Prereleases and build metadata/);
    assert.throws(() => parseVersion('1.2.3+build.5'), /Prereleases and build metadata/);
    assert.throws(() => parseVersion('1.2.3-01'), /Not a SemVer/); // leading zero in a numeric prerelease id
  });

  it('tags are v + a release version', () => {
    assert.ok(isReleaseTag('v1.2.3'));
    for (const t of ['1.2.3', 'v1.2', 'v1.2.3-rc1', 'V1.2.3', 'phase-2']) assert.ok(!isReleaseTag(t), t);
    assert.equal(latestTag(['v1.9.0', 'v1.10.0', 'v1.2.0', 'phase-2', 'v2.0.0-rc.1', 'v01.0.0']), 'v1.10.0');
    assert.equal(latestTag([]), null);
  });

  it('release branches are release/v + a release version', () => {
    assert.equal(releaseBranch('1.2.0'), 'release/v1.2.0');
    assert.throws(() => releaseBranch('1.2'), /Not a SemVer/);
    assert.throws(() => releaseBranch('1.2.0-rc.1'), /Prereleases/);
  });
});

describe('versionCode', () => {
  it('is MAJOR*10000 + MINOR*100 + PATCH', () => {
    assert.equal(versionCodeFor('1.1.0'), 10100);
    assert.equal(versionCodeFor('1.2.3'), 10203);
    assert.equal(versionCodeFor('2.0.0'), 20000);
    assert.equal(versionCodeFor('0.0.1'), 1);
    assert.equal(versionCodeFor('1.99.99'), 19999);
  });

  it('refuses MINOR or PATCH of 100 or more', () => {
    assert.throws(() => versionCodeFor('1.100.0'), /below 100/);
    assert.throws(() => versionCodeFor('1.0.100'), /below 100/);
  });

  it('rises with the version (monotonic over main’s current code 2)', () => {
    const order = ['1.1.0', '1.1.1', '1.2.0', '1.99.99', '2.0.0'].map(versionCodeFor);
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.ok(order[0] > 2);
  });
});

describe('classify', () => {
  it('title fallback: bump and section', () => {
    const cases = [
      [REAL.app, 'minor', 'Added'],
      [REAL.featApp, 'minor', 'Added'],
      [REAL.server, 'minor', 'Added'],
      [REAL.serverCaps, 'minor', 'Added'],
      [REAL.fixApp, 'patch', 'Fixed'],
      [REAL.fixServer, 'patch', 'Fixed'],
      [REAL.shared, 'patch', 'Changed'],
      [REAL.plain, 'patch', 'Changed'],
      [REAL.noType, 'patch', 'Changed'],
      ['perf(app): faster Today (#7)', 'patch', 'Changed'],
      ['copy: friendlier empty states (#8)', 'patch', 'Changed'],
      ['revert: the old picker (#9)', 'patch', 'Removed'],
      ['app!: a new sync format (#10)', 'major', 'Breaking'],
      ['feat(server)!: the sync cursor changes (#11)', 'major', 'Breaking'],
      ['fix(app): BREAKING is only a word here (#12)', 'patch', 'Fixed'], // the label or ! marks a breaking change
    ];
    for (const [title, bump, section] of cases) {
      const r = c(title);
      assert.equal(r.bump, bump, title);
      assert.equal(r.section, section, title);
      assert.equal(r.skip, false, title);
    }
  });

  it('merge commits (a release branch merged back into main) are skipped', () => {
    for (const t of ['Merge pull request #98 from derrickmehaffy/release/v1.2.0', "Merge branch 'main' into release/v1.2.0", "Merge remote-tracking branch 'origin/main' into ci/x"]) {
      assert.equal(c(t).skip, true, t);
    }
  });

  it('docs, test, ci, chore, build, refactor and release are skipped (as pr-labels marks them)', () => {
    for (const t of [REAL.docs, REAL.chore, REAL.ci, REAL.release, 'test(app): more cases (#1)', 'build(deps): bump expo (#2)', 'refactor(server): split a file (#3)']) {
      assert.equal(c(t).skip, true, t);
    }
  });

  it('labels win over the title', () => {
    assert.equal(c(REAL.fixApp, ['semver:minor']).bump, 'minor');
    assert.equal(c(REAL.fixApp, ['semver:minor']).section, 'Added');
    assert.equal(c(REAL.app, ['semver:patch']).bump, 'patch');
    assert.equal(c(REAL.app, ['semver:patch']).section, 'Changed');
    assert.equal(c(REAL.app, ['semver:major']).section, 'Breaking');
    assert.equal(c(REAL.app, ['changelog:skip']).skip, true);
    assert.equal(c(REAL.docs, ['semver:patch']).skip, false); // a label brings a docs title back in
    assert.equal(c(REAL.app, ['release']).skip, true); // the release PR's own label
    assert.equal(c('refactor(app): a big one (#5)', ['semver:minor']).skip, false);
    assert.equal(c(REAL.app, [{ name: 'Semver:Major' }]).bump, 'major'); // gh label objects, any case
    assert.equal(c(REAL.fixApp, ['semver:patch', 'semver:major']).bump, 'major'); // the highest label
  });

  it('security entries say nothing more than "Security hardening"', () => {
    for (const t of [REAL.sec, REAL.secApp, 'fix(security): tighten CORS (#12)']) {
      const r = c(t);
      assert.equal(r.section, 'Security', t);
      assert.equal(r.text, 'Security hardening', t);
    }
    assert.equal(c(REAL.secApp).bump, 'minor'); // app: is still a minor bump
    assert.equal(c(REAL.fixApp, ['security']).section, 'Security'); // the security label
    // Redacted whatever else it is: breaking, a sec/security type or scope, the old section label
    for (const [t, labels] of [
      ['fix(server)!: reject tokens signed with the old key (#13)', ['security']],
      ['feat(server): rotate the session key (#14)', ['semver:major', 'security']],
      ['sec: rate-limit the login (#15)', []],
      ['fix(sec): tighten the cookie (#16)', []],
      ['fix(app): an odd one (#17)', ['changelog:security']],
    ]) {
      const r = c(t, labels);
      assert.equal(r.section, 'Security', t);
      assert.equal(r.text, 'Security hardening', t);
    }
    assert.equal(c('fix(server)!: reject old tokens (#13)', ['security']).bump, 'major'); // the bump is kept
    assert.equal(c(REAL.fixApp, ['security']).text, 'Security hardening');
  });

  it('the draft text drops the prefix and the (#N), and starts with a capital', () => {
    assert.equal(c(REAL.fixApp).text, 'Natural-key clashes keep the lower documentId on every device');
    assert.equal(c(REAL.fixApp).pr, 83);
    assert.equal(c(REAL.noType).text, 'DELETE /api/me: self-delete with a fresh password check (stacked on #38)');
  });
});

describe('the release', () => {
  const items = (...titles) => titles.map((t) => c(t));

  it('takes the highest bump of the included PRs', () => {
    assert.equal(releaseBump(items(REAL.fixApp, REAL.shared)), 'patch');
    assert.equal(releaseBump(items(REAL.fixApp, REAL.app, REAL.docs)), 'minor');
    assert.equal(releaseBump(items(REAL.fixApp, 'app!: new data (#9)')), 'major');
    assert.equal(releaseBump([c('app!: x (#1)', ['changelog:skip']), c(REAL.fixApp)]), 'patch'); // a skipped PR doesn't count
  });

  it('refuses when only docs, ci, chore or skipped PRs came in, whatever the bump', () => {
    for (const bump of ['auto', 'minor']) {
      assert.throws(() => nextRelease({ current: '1.1.0', currentCode: 2, bump, items: items(REAL.docs, REAL.ci, REAL.chore) }), /Nothing to release/);
    }
    assert.throws(() => nextRelease({ current: '1.1.0', currentCode: 2, override: '2.0.0', items: [] }), /Nothing to release/);
  });

  it('auto, explicit and override versions, with the derived versionCode', () => {
    const its = items(REAL.app, REAL.fixApp);
    assert.deepEqual(nextRelease({ current: '1.1.0', currentCode: 2, items: its }), { version: '1.2.0', versionCode: 10200, bump: 'minor', auto: 'minor' });
    assert.deepEqual(nextRelease({ current: '1.1.0', currentCode: 2, bump: 'patch', items: its }), { version: '1.1.1', versionCode: 10101, bump: 'patch', auto: 'minor' });
    assert.equal(nextRelease({ current: '1.1.0', currentCode: 2, override: '1.5.0', items: its }).versionCode, 10500);
    assert.throws(() => nextRelease({ current: '1.1.0', currentCode: 2, override: '1.1.0', items: its }), /not higher/);
    assert.throws(() => nextRelease({ current: '1.1.0', currentCode: 2, override: '1.2.0-rc.1', items: its }), /Prereleases/);
    assert.throws(() => nextRelease({ current: '1.1.0', currentCode: 2, bump: 'huge', items: its }), /bump must be/);
    assert.throws(() => nextRelease({ current: '1.99.0', currentCode: 2, bump: 'minor', items: its }), /below 100/);
    assert.throws(() => nextRelease({ current: '1.1.0', currentCode: 20000, items: its }), /not higher than the current 20000/);
  });
});

describe('publish gates', () => {
  const SHA = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
  const run = (name, extra = {}) => ({ name, status: 'completed', conclusion: 'success', startedAt: '2026-11-30T10:00:00Z', app: 'github-actions', ...extra });
  const green = [run('app-checks'), run('server-checks')];
  const qa = (body, extra = {}) => ({ body, createdAt: '2026-11-30T12:00:00Z', association: 'OWNER', ...extra });
  const approved = [qa(`QA: APPROVED ${SHA}\n\nAll good.`)];
  const gate = (checkRuns, comments) => releaseGates({ checkRuns, comments, sha: SHA }).join(' | ');

  it('green Actions checks and an owner\'s QA: APPROVED naming the sha pass', () => {
    assert.equal(gate(green, approved), '');
  });

  it('SEC-073: only the full sha right after QA: APPROVED names the commit', () => {
    for (const n of [7, 12, 39]) assert.match(gate(green, [qa(`QA: APPROVED ${SHA.slice(0, n)}`)]), /doesn't name this commit/, `a ${n}-character prefix`);
    assert.match(gate(green, [qa(`QA: APPROVED (${SHA})`)]), /doesn't name this commit/, 'in brackets');
    assert.match(gate(green, [qa(`QA: APPROVED for ${SHA}`)]), /doesn't name this commit/, 'not right after the verdict');
    assert.match(gate(green, [qa(`QA: APPROVED ${SHA}0`)]), /doesn't name this commit/, 'a longer hex run');
    assert.equal(gate(green, [qa(`QA: APPROVED ${SHA.toUpperCase()} on the Fold cover`)]), '', 'case-insensitive, text after a space');
  });

  it('red, missing or running required checks refuse; the latest run counts', () => {
    assert.match(gate([green[0], run('server-checks', { conclusion: 'failure' })], approved), /server-checks is failure/);
    assert.match(gate([green[0]], approved), /server-checks has not run/);
    assert.match(gate([green[0], run('server-checks', { status: 'in_progress', conclusion: null })], approved), /still in_progress/);
    assert.equal(gate([...green, run('server-checks', { conclusion: 'failure', startedAt: '2026-11-30T08:00:00Z' })], approved), '');
  });

  it('a check run of the same name from another app does not count', () => {
    assert.match(gate([green[0], run('server-checks', { app: 'some-other-app' })], approved), /server-checks has not run on this commit \(from GitHub Actions\)/);
    const spoofedLater = [...green, run('server-checks', { app: 'evil', conclusion: 'failure', startedAt: '2026-11-30T11:00:00Z' })];
    assert.equal(gate(spoofedLater, approved), ''); // ignored either way
  });

  it('publish before QA: no verdict, a non-approval, or an approval of another sha refuses', () => {
    assert.match(gate(green, []), /no QA verdict/);
    assert.match(gate(green, [...approved, qa(`QA: CHANGES REQUESTED ${SHA}`, { createdAt: '2026-11-30T13:00:00Z' })]), /not QA: APPROVED/);
    assert.match(gate(green, [qa('QA: APPROVED 9999999')]), /doesn't name this commit/);
    assert.match(gate(green, [qa('QA: APPROVED')]), /doesn't name this commit/);
    assert.match(gate(green, [qa(`QA: APPROVED\n\nfor ${SHA}`)]), /doesn't name this commit/); // the sha must be on the verdict line
    assert.equal(gate(green, [...approved, qa('Looks fine to me', { createdAt: '2026-11-30T15:00:00Z' })]), ''); // not a verdict
  });

  it('the sha must be on the verdict line itself, not the next one', () => {
    assert.match(gate(green, [qa(`QA: APPROVED\n${SHA}`)]), /doesn't name this commit/);
    assert.match(gate(green, [qa(`QA: APPROVED 9999999`)]), /needs "QA: APPROVED 1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d" \(the full sha\)/);
  });

  it('an edited latest verdict blocks, whatever it says; an earlier verdict never takes its place', () => {
    const edited = (body, extra = {}) => qa(body, { updatedAt: '2026-11-30T18:00:00Z', ...extra });
    assert.match(gate(green, [edited(`QA: APPROVED ${SHA}`)]), /was edited/);
    // An approval, then a rejection whose typo was fixed by an edit: still blocked (fail closed)
    const approvedThenEditedRejection = [qa(`QA: APPROVED ${SHA}`), edited(`QA: CHANGES REQUESTED ${SHA}`, { createdAt: '2026-11-30T13:00:00Z' })];
    assert.match(gate(green, approvedThenEditedRejection), /was edited/);
    // A rejection, then an approval edited in: blocked
    const rejectedThenEdited = [qa(`QA: CHANGES REQUESTED ${SHA}`), edited(`QA: APPROVED ${SHA}`, { createdAt: '2026-11-30T13:00:00Z' })];
    assert.match(gate(green, rejectedThenEdited), /was edited/);
    // A new, unedited approval after the edited one passes
    assert.equal(gate(green, [...rejectedThenEdited, qa(`QA: APPROVED ${SHA}`, { createdAt: '2026-11-30T19:00:00Z' })]), '');
    // Unedited: updatedAt equal to createdAt is fine
    assert.equal(gate(green, [qa(`QA: APPROVED ${SHA}`, { updatedAt: '2026-11-30T12:00:00Z' })]), '');
  });

  it('a backdated commit cannot borrow an old approval: the approval names a sha, not a time', () => {
    const old = [qa('QA: APPROVED 0123456', { createdAt: '2099-01-01T00:00:00Z' })]; // newer than any commit date
    assert.match(gate(green, old), /doesn't name this commit/);
  });

  it('only owners, members and collaborators give verdicts (the repository is public)', () => {
    assert.match(gate(green, [qa(`QA: APPROVED ${SHA}`, { association: 'NONE' })]), /no QA verdict/);
    assert.match(gate(green, [qa(`QA: APPROVED ${SHA}`, { association: 'CONTRIBUTOR' })]), /no QA verdict/);
    // A stranger's later "approval" can't override a member's request for changes
    const mixed = [qa(`QA: CHANGES REQUESTED ${SHA}`), qa(`QA: APPROVED ${SHA}`, { association: 'NONE', createdAt: '2026-11-30T16:00:00Z' })];
    assert.match(gate(green, mixed), /not QA: APPROVED/);
    assert.equal(gate(green, [qa(`QA: APPROVED ${SHA}`, { association: 'COLLABORATOR' })]), '');
    // A stranger's rejection doesn't block a member's approval either
    const strangerRejects = [qa(`QA: APPROVED ${SHA}`), qa(`QA: REJECTED ${SHA}`, { association: 'NONE', createdAt: '2026-11-30T17:00:00Z' })];
    assert.equal(gate(green, strangerRejects), '');
  });
});

describe('CHANGELOG (Keep a Changelog 1.1.0)', () => {
  const items = [REAL.app, REAL.fixApp, REAL.sec, 'revert: the old picker (#9)', 'app!: a new sync format (#10)', REAL.shared, REAL.docs, REAL.ci].map((t) => c(t));
  const section = renderSection({ version: '1.2.0', date: '2026-11-30', items });

  it('sections in order, empty ones left out, one line per change ending (#N)', () => {
    assert.equal(
      section,
      [
        '## [1.2.0] - 2026-11-30',
        '',
        '### Breaking',
        '',
        '- A new sync format (#10)',
        '',
        '### Added',
        '',
        '- Daily steps from Health Connect, on Today and in the check-in (phase 2 PR 13) (#89)',
        '',
        '### Changed',
        '',
        '- Rolling steps baseline (check-in vectors v1.1); progressionByLoad runner; check-in research-match (#81)',
        '',
        '### Fixed',
        '',
        '- Natural-key clashes keep the lower documentId on every device (#83)',
        '',
        '### Security',
        '',
        '- Security hardening (#24)',
        '',
        '### Removed',
        '',
        '- The old picker (#9)',
        '',
      ].join('\n'),
    );
    assert.doesNotMatch(section, /SEC-|docs|release workflows/);
  });

  it('a new file gets the header, the section and the release link', () => {
    const out = updateChangelog('', { section, link: compareLink({ repo: 'o/r', version: '1.2.0', previousTag: null }) });
    assert.match(out, /^# Changelog\n\nAll notable changes/);
    assert.match(out, /keepachangelog\.com\/en\/1\.1\.0/);
    assert.match(out, /semver\.org\/spec\/v2\.0\.0/);
    assert.ok(out.endsWith('\n[1.2.0]: https://github.com/o/r/releases/tag/v1.2.0\n'));
  });

  it('the next release goes first, and its compare link first in the link block', () => {
    const first = updateChangelog('', { section, link: compareLink({ repo: 'o/r', version: '1.2.0', previousTag: null }) });
    const next = renderSection({ version: '1.2.1', date: '2026-12-02', items: [c(REAL.fixApp)] });
    const out = updateChangelog(first, { section: next, link: compareLink({ repo: 'o/r', version: '1.2.1', previousTag: 'v1.2.0' }) });
    const at = (s) => out.indexOf(s);
    assert.ok(at('# Changelog') < at('## [1.2.1]') && at('## [1.2.1]') < at('## [1.2.0]'));
    assert.ok(out.endsWith('\n[1.2.1]: https://github.com/o/r/compare/v1.2.0...v1.2.1\n[1.2.0]: https://github.com/o/r/releases/tag/v1.2.0\n'));
    assert.doesNotMatch(out, /\n\n\n/);
    // The Release body is the section verbatim, without the heading and without the links
    assert.equal(notesFor(out, '1.2.1'), '### Fixed\n\n- Natural-key clashes keep the lower documentId on every device (#83)');
    assert.equal(notesFor(out, '1.2.0'), section.split('\n').slice(2).join('\n').trim());
    assert.equal(notesFor(out, '1.2'), null);
  });
});

describe('app.config', () => {
  const src = ['const config = {', '  // versionCode must rise', "  version: '1.1.0',", '  android: {', "    package: 'app.nokaru',", '    versionCode: 2,', '  },', '};'].join('\n');

  it('reads and writes version and versionCode, touching nothing else', () => {
    assert.deepEqual(readAppConfig(src), { version: '1.1.0', versionCode: 2 });
    const out = writeAppConfig(src, { version: '1.2.0', versionCode: 10200 });
    assert.deepEqual(readAppConfig(out), { version: '1.2.0', versionCode: 10200 });
    assert.equal(out.replace("'1.2.0'", "'1.1.0'").replace('versionCode: 10200', 'versionCode: 2'), src);
  });

  it('refuses a file with none or two of either line', () => {
    assert.throws(() => readAppConfig(src.replace('    versionCode: 2,\n', '')), /exactly one versionCode/);
    assert.throws(() => readAppConfig(`${src}\nconst x = {\n  version: '0.0.1',\n};`), /exactly one version:/);
  });

  it('the real app/app.config.ts has exactly one of each', () => {
    const { version, versionCode } = readAppConfig(fs.readFileSync(path.join(here, '../../app/app.config.ts'), 'utf8'));
    assert.ok(isReleaseVersion(version));
    assert.ok(versionCode >= 1);
  });
});

describe('cli (on a scratch git repo)', () => {
  const cli = path.join(here, 'cli.mjs');
  const repo = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-release-'));
    const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    run('init', '-q', '-b', 'main');
    // Independent of the developer's global git config (identity, signing, annotated tags)
    for (const [k, v] of [['user.email', 'test@example.test'], ['user.name', 'Test'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false'], ['tag.forceSignAnnotated', 'false']]) run('config', k, v);
    fs.mkdirSync(path.join(dir, 'app'));
    const commit = (subject, files = {}) => {
      for (const [f, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), content);
      fs.writeFileSync(path.join(dir, 'touch'), subject);
      run('add', '-A');
      run('commit', '-q', '-m', subject);
    };
    const config = (v, code) => `const c = {\n  version: '${v}',\n  android: {\n    versionCode: ${code},\n  },\n};\n`;
    const node = (...args) =>
      execFileSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_ACTIONS: '', RUNNER_TEMP: dir, GITHUB_REPOSITORY: 'o/r' } });
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    return { dir, run, commit, config, node, read };
  };

  it('prepare (offline): since the last version change when there is no tag; derived versionCode; Keep a Changelog', () => {
    const r = repo();
    r.commit('app: first thing (#1)', { 'app/app.config.ts': r.config('1.0.0', 1) });
    r.commit('app: version 1.1.0 (#2)', { 'app/app.config.ts': r.config('1.1.0', 2) });
    r.commit('fix(app): a fix (#3)');
    r.commit('docs: words (#4)');
    const out = r.node('prepare', '--offline');
    assert.match(out, /version=1\.1\.1/);
    assert.match(out, /prs=3 4\n/); // every merged PR in the range goes on the milestone, skipped ones too
    assert.match(out, /version_code=10101/);
    assert.deepEqual(readAppConfig(r.read('app/app.config.ts')), { version: '1.1.1', versionCode: 10101 });
    const log = r.read('CHANGELOG.md');
    assert.match(log, /## \[1\.1\.1\] - \d{4}-\d{2}-\d{2}\n\n### Fixed\n\n- A fix \(#3\)/);
    assert.match(log, /\[1\.1\.1\]: https:\/\/github\.com\/o\/r\/releases\/tag\/v1\.1\.1\n$/);
    assert.doesNotMatch(log, /First thing|Words|Version 1\.1\.0/);
  });

  const gates = (r, data) => {
    // Outside the repository, so the release commit never picks it up
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-gates-')), 'gates.json');
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const CHECKS = [
    { name: 'app-checks', status: 'completed', conclusion: 'success', startedAt: '2099-01-01T00:00:00Z', app: 'github-actions' },
    { name: 'server-checks', status: 'completed', conclusion: 'success', startedAt: '2099-01-01T00:00:00Z', app: 'github-actions' },
  ];
  const headOf = (r, ref) => {
    try {
      return r.run('rev-parse', '--verify', '--quiet', ref).trim();
    } catch {
      return 'no-such-branch';
    }
  };
  /** Green checks and an owner's QA: APPROVED naming the release branch's current head. */
  const green = (r, version) => ({
    checkRuns: CHECKS,
    comments: [{ body: `QA: APPROVED ${headOf(r, `release/v${version}`)}`, createdAt: '2099-01-01T00:00:00Z', association: 'OWNER' }],
  });
  /** What release-prepare does: bump on main's head, then commit that on release/vX.Y.Z. */
  const cutRelease = (r, ...args) => {
    const out = r.node('prepare', '--offline', ...args);
    const version = /version=(\S+)/.exec(out)[1];
    r.run('switch', '-q', '-c', `release/v${version}`);
    r.run('add', '-A');
    r.run('commit', '-q', '-m', `release: v${version}`);
    r.run('switch', '-q', 'main');
    return version;
  };
  const publish = (r, version, data = green(r, version)) =>
    r.node('check-publish', '--version', version, '--branch', `release/v${version}`, '--gates-data', gates(r, data));

  it('the first release after the hand-made v1.1.0 (tag at versionCode 2): cut from main, then publish its exact head', () => {
    const r = repo();
    r.commit('app: version 1.1.0 (versionCode 2) for the phase 2 test APK (#92)', { 'app/app.config.ts': r.config('1.1.0', 2) });
    r.run('tag', 'v1.1.0'); // lightweight, as on main
    r.commit('feat(server): optional IANA timeZone on daily steps (#90)');
    r.commit('ci(release): release workflows (#93)');
    assert.equal(cutRelease(r), '1.2.0');
    // main is untouched by the cut: still 1.1.0
    assert.equal(readAppConfig(r.read('app/app.config.ts')).version, '1.1.0');
    const sha = r.run('rev-parse', 'release/v1.2.0').trim();
    const ok = publish(r, '1.2.0');
    assert.match(ok, new RegExp(`version=1\\.2\\.0\\nversion_code=10200\\ntag=v1\\.2\\.0\\nsha=${sha}\\nbranch=release/v1\\.2\\.0`));
    assert.match(r.node('notes', '--version', '1.2.0', '--ref', sha), /### Added\n\n- Optional IANA timeZone on daily steps \(#90\)/);
  });

  it('QA blocker: a feat that lands on main after the cut never gets into the release', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 10100) });
    r.run('tag', 'v1.1.0');
    r.commit('fix(app): a fix (#2)');
    cutRelease(r);
    const releaseSha = r.run('rev-parse', 'release/v1.1.1').trim();
    r.commit('feat(app): lands on main during the release (#3)');
    const out = publish(r, '1.1.1');
    assert.match(out, new RegExp(`sha=${releaseSha}`)); // the release branch's head, not main's
    assert.notEqual(r.run('rev-parse', 'main').trim(), releaseSha);
    assert.doesNotMatch(r.run('log', '--format=%s', releaseSha), /lands on main/);
  });

  it('publish refuses: no release branch, an existing tag, red CI, no QA approval', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 10100) });
    r.run('tag', 'v1.1.0');
    r.commit('fix(app): a fix (#2)');
    assert.throws(() => publish(r, '1.1.1'), /no release\/v1\.1\.1 branch/);
    cutRelease(r);
    const ok = green(r, '1.1.1');
    assert.throws(() => publish(r, '1.1.1', { ...ok, checkRuns: [CHECKS[0], { ...CHECKS[1], conclusion: 'failure' }] }), /server-checks is failure/);
    assert.throws(() => publish(r, '1.1.1', { ...ok, comments: [] }), /no QA verdict/);
    // QA approved the head, then the PM pushed a notes edit: the approval names the old head
    r.run('switch', '-q', 'release/v1.1.1');
    r.commit('docs: curate the notes', { 'CHANGELOG.md': r.read('CHANGELOG.md') + '\n' });
    r.run('switch', '-q', 'main');
    assert.throws(() => publish(r, '1.1.1', ok), /doesn't name this commit/);
    assert.match(publish(r, '1.1.1'), /tag=v1\.1\.1/);
    r.run('tag', 'v1.1.1', 'release/v1.1.1');
    assert.throws(() => publish(r, '1.1.1'), /Tag v1\.1\.1 already exists/);
    assert.throws(() => r.node('check-publish', '--version', '1.1', '--gates-data', 'x'), /MAJOR\.MINOR\.PATCH/);
  });

  it('publish refuses a release branch whose version or versionCode is wrong, or not above the latest tag', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 10100) });
    r.run('tag', 'v1.1.0');
    const notes = '## [1.2.0] - d\n\n### Added\n\n- X (#2)\n';
    r.run('switch', '-q', '-c', 'release/v1.2.0');
    r.commit('release: v1.2.0', { 'app/app.config.ts': r.config('1.2.0', 10101), 'CHANGELOG.md': notes });
    r.run('switch', '-q', 'main');
    assert.throws(() => publish(r, '1.2.0'), /1\.2\.0 needs 10200/);
    r.run('switch', '-q', 'release/v1.2.0');
    r.commit('fix the code', { 'app/app.config.ts': r.config('1.3.0', 10300) });
    r.run('switch', '-q', 'main');
    assert.throws(() => publish(r, '1.2.0'), /app\.config on release\/v1\.2\.0 .* is 1\.3\.0, not 1\.2\.0/);
  });

  it('after the merge-back, the next prepare skips the merge commit and fixes already shipped on the release milestone', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 10100) });
    r.run('tag', 'v1.1.0');
    r.commit('feat(app): a feature (#2)');
    cutRelease(r);
    r.commit('fix(app): a fix on main, cherry-picked into the release (#3)');
    r.run('tag', 'v1.2.0', 'release/v1.2.0');
    // Before the merge-back, main is behind the tag: prepare says so
    assert.throws(() => r.node('prepare', '--offline'), /merge release\/v1\.2\.0 back into main first/);
    r.run('merge', '--no-ff', '-q', '-m', 'Merge pull request #4 from derrickmehaffy/release/v1.2.0', 'release/v1.2.0');
    r.commit('fix(app): a later fix (#5)');
    fs.writeFileSync(path.join(r.dir, 'prs.json'), JSON.stringify({ 3: { title: 'fix(app): a fix on main, cherry-picked into the release', milestone: 'v1.2.0' }, 5: { title: 'fix(app): a later fix' } }));
    const out = r.node('prepare', '--pr-data', 'prs.json');
    assert.match(out, /Already released, left out: #3 \(v1\.2\.0\)/);
    assert.match(out, /version=1\.2\.1\nversion_code=10201/);
    assert.match(out, /prs=5\n/);
    const section = r.read('release-notes.md');
    assert.match(section, /- A later fix \(#5\)/);
    assert.doesNotMatch(section, /cherry-picked|Merge pull request/);
  });
});

describe('env-files.sh (the release build\'s clean-checkout check)', () => {
  const script = path.join(here, 'env-files.sh');
  const runIn = (files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-env-'));
    for (const f of files) fs.writeFileSync(path.join(dir, f), 'X=1\n');
    try {
      return { code: 0, out: execFileSync('bash', [script, dir], { encoding: 'utf8' }) };
    } catch (e) {
      return { code: e.status, out: String(e.stdout) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it('passes with no env files (the bug: a literal .env was always listed)', () => {
    assert.equal(runIn([]).code, 0);
    assert.equal(runIn(['.env.example', 'app.config.ts']).code, 0);
  });

  it('fails, naming them, for each file the bundler would read', () => {
    for (const f of ['.env', '.env.local', '.env.production', '.env.development.local', '.env.production.local']) {
      const r = runIn([f]);
      assert.equal(r.code, 1, f);
      assert.ok(r.out.includes(f), f);
    }
    const both = runIn(['.env', '.env.production.local']);
    assert.equal(both.code, 1);
    // A name two patterns match is listed once
    assert.equal(both.out.match(/\.env\.production\.local/g).length, 1);
  });
});
