// Run: node --test 'scripts/release/*.test.mjs'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  autoBump,
  bumpVersion,
  classify,
  latestTag,
  nextVersion,
  notesFor,
  prependChangelog,
  readAppConfig,
  releaseSubjectVersion,
  renderNotes,
  writeAppConfig,
} from './lib.mjs';

// Real squash subjects from main
const REAL = {
  app: 'app: daily steps from Health Connect, on Today and in the check-in (phase 2 PR 13) (#89)',
  server: 'server: never auto-open the admin; dev-only admin seed (SEED_DEV_ADMIN) (#91)',
  serverCaps: 'Server: one Cache-Control policy for /api (public only for anonymous recipe reads) (#63)',
  featApp: 'feat(app): Health Connect native setup (steps read) and privacy rationale (#56)',
  featServer: 'feat(server): /api/health reports the commit of the running build (#43)',
  fixApp: 'fix(app): natural-key clashes keep the lower documentId on every device (#83)',
  fixServer: 'fix(server): a workout session\'s gymId must be one of the user\'s own gyms (#65)',
  fixShared: 'fix(shared): inclineStep: always step back on hard or pain; 7-day gap; walks-only unlock (28 days + 6 walks) (#77)',
  shared: 'shared: rolling steps baseline (check-in vectors v1.1); progressionByLoad runner; check-in research-match (#81)',
  plain: 'Progression by load: assisted takes help off, bodyweight and band never get a weight (shared #74 + #75 + app) (#76)',
  noColon: 'DELETE /api/me: self-delete with a fresh password check (stacked on #38) (#40)',
  docs: 'docs(site): privacy profile line: the usual day is context only, not a target input (#48)',
  chore: 'chore(shared): the equipment generator names its in-repo source, and takes --src (#59)',
  ci: 'ci: release-apk workflow (#93)',
  release: 'release: v1.2.0 (#94)',
};

describe('classify', () => {
  const cases = [
    [REAL.app, 'minor', 'Features', false],
    [REAL.featApp, 'minor', 'Features', false],
    [REAL.server, 'minor', 'Server', false],
    [REAL.serverCaps, 'minor', 'Server', false],
    [REAL.featServer, 'minor', 'Server', false],
    [REAL.fixApp, 'patch', 'Fixes', false],
    [REAL.fixServer, 'patch', 'Server', false],
    [REAL.fixShared, 'patch', 'Fixes', false],
    [REAL.shared, 'patch', 'Other', false],
    [REAL.plain, 'patch', 'Other', false],
    [REAL.docs, 'patch', 'Other', true],
    [REAL.chore, 'patch', 'Other', true],
    [REAL.ci, 'patch', 'Other', true],
    [REAL.release, 'patch', 'Other', true],
  ];
  for (const [subject, bump, group, excluded] of cases) {
    it(`${subject.slice(0, 40)}… → ${bump}, ${group}${excluded ? ', excluded' : ''}`, () => {
      const c = classify(subject);
      assert.equal(c.bump, bump);
      assert.equal(c.group, group);
      assert.equal(c.excluded, excluded);
    });
  }

  it('a colon later in the subject is not a type ("DELETE /api/me: …")', () => {
    const c = classify(REAL.noColon);
    assert.equal(c.type, null);
    assert.equal(c.group, 'Other');
    assert.equal(c.pr, 40);
  });

  it('! before the colon, or BREAKING anywhere, is major', () => {
    assert.equal(classify('app!: drop Android 7 support (#1)').bump, 'major');
    assert.equal(classify('feat(server)!: remove /api/v0 (#2)').bump, 'major');
    assert.equal(classify('server: BREAKING the sync cursor changes (#3)').bump, 'major');
    assert.equal(classify('fix: BREAKINGLY fast (#4)').bump, 'patch');
  });

  it('an excluded type is never major, even with !', () => {
    assert.equal(classify('docs!: rewrite (#5)').bump, 'patch');
  });

  it('reads the PR number and title', () => {
    const c = classify(REAL.fixApp);
    assert.equal(c.pr, 83);
    assert.equal(c.title, 'fix(app): natural-key clashes keep the lower documentId on every device');
  });
});

describe('autoBump', () => {
  it('takes the largest bump', () => {
    assert.equal(autoBump([REAL.fixApp, REAL.shared]), 'patch');
    assert.equal(autoBump([REAL.fixApp, REAL.app, REAL.docs]), 'minor');
    assert.equal(autoBump([REAL.fixApp, 'app!: new data model (#9)']), 'major');
  });

  it('is patch when unsure: no subjects, or only excluded ones', () => {
    assert.equal(autoBump([]), 'patch');
    assert.equal(autoBump([REAL.docs, REAL.chore, REAL.ci]), 'patch');
  });
});

describe('versions', () => {
  it('bumps', () => {
    assert.equal(bumpVersion('1.1.0', 'patch'), '1.1.1');
    assert.equal(bumpVersion('1.1.3', 'minor'), '1.2.0');
    assert.equal(bumpVersion('1.9.3', 'major'), '2.0.0');
  });

  it('auto uses the subjects; an explicit bump ignores them', () => {
    assert.deepEqual(nextVersion({ current: '1.1.0', subjects: [REAL.app] }), { version: '1.2.0', bump: 'minor' });
    assert.deepEqual(nextVersion({ current: '1.1.0', bump: 'patch', subjects: [REAL.app] }), { version: '1.1.1', bump: 'patch' });
    assert.deepEqual(nextVersion({ current: '1.1.0', bump: 'major' }), { version: '2.0.0', bump: 'major' });
  });

  it('an override must be X.Y.Z and higher', () => {
    assert.deepEqual(nextVersion({ current: '1.1.0', override: '1.5.0' }), { version: '1.5.0', bump: 'override' });
    assert.throws(() => nextVersion({ current: '1.1.0', override: '1.1.0' }), /not higher/);
    assert.throws(() => nextVersion({ current: '1.1.0', override: '1.0.9' }), /not higher/);
    assert.throws(() => nextVersion({ current: '1.1.0', override: 'v1.2.0' }), /X\.Y\.Z/);
    assert.throws(() => nextVersion({ current: '1.1.0', bump: 'huge' }), /bump must be/);
  });

  it('latestTag compares numerically and ignores other tags', () => {
    assert.equal(latestTag(['v1.9.0', 'v1.10.0', 'v1.2.0', 'phase-2', 'v2.0.0-rc1']), 'v1.10.0');
    assert.equal(latestTag([]), null);
  });

  it('releaseSubjectVersion reads only a release squash subject', () => {
    assert.equal(releaseSubjectVersion('release: v1.2.0 (#94)'), '1.2.0');
    assert.equal(releaseSubjectVersion('release: v1.2.0'), '1.2.0');
    assert.equal(releaseSubjectVersion('release: v1.2.0 (#94)\n\nbody'), '1.2.0');
    assert.equal(releaseSubjectVersion('release: v1.2 (#94)'), null);
    assert.equal(releaseSubjectVersion('app: release: v1.2.0 notes (#95)'), null);
    assert.equal(releaseSubjectVersion(''), null);
  });
});

describe('notes and changelog', () => {
  const subjects = [REAL.app, REAL.fixApp, REAL.server, REAL.fixServer, REAL.shared, REAL.docs, REAL.ci];
  const section = renderNotes({ version: '1.2.0', date: '2026-11-29', subjects });

  it('groups in order, excludes docs/chore/ci, keeps "title (#N)"', () => {
    assert.equal(
      section,
      [
        '## v1.2.0 (2026-11-29)',
        '',
        '### Features',
        '',
        '- app: daily steps from Health Connect, on Today and in the check-in (phase 2 PR 13) (#89)',
        '',
        '### Fixes',
        '',
        '- fix(app): natural-key clashes keep the lower documentId on every device (#83)',
        '',
        '### Server',
        '',
        '- server: never auto-open the admin; dev-only admin seed (SEED_DEV_ADMIN) (#91)',
        "- fix(server): a workout session's gymId must be one of the user's own gyms (#65)",
        '',
        '### Other',
        '',
        '- shared: rolling steps baseline (check-in vectors v1.1); progressionByLoad runner; check-in research-match (#81)',
        '',
      ].join('\n'),
    );
  });

  it('says so when everything is excluded', () => {
    assert.match(renderNotes({ version: '1.2.1', date: 'd', subjects: [REAL.docs] }), /No user-facing changes/);
  });

  it('creates the changelog, then prepends newest first, and reads a section back', () => {
    const first = prependChangelog('', section);
    assert.match(first, /^# Changelog\n/);
    const second = prependChangelog(first, renderNotes({ version: '1.3.0', date: '2026-12-10', subjects: [REAL.fixApp] }));
    assert.ok(second.indexOf('## v1.3.0') < second.indexOf('## v1.2.0'));
    assert.ok(second.indexOf('# Changelog') < second.indexOf('## v1.3.0'));
    assert.equal(notesFor(second, '1.3.0'), '### Fixes\n\n- fix(app): natural-key clashes keep the lower documentId on every device (#83)');
    assert.match(notesFor(second, '1.2.0'), /^### Features/);
    assert.equal(notesFor(second, '1.2'), null);
    assert.equal(notesFor(second, '9.9.9'), null);
  });
});

describe('app.config', () => {
  const src = [
    'const config = {',
    '  // versionCode must rise for every APK',
    "  version: '1.1.0',",
    '  android: {',
    "    package: 'app.nokaru',",
    '    versionCode: 2,',
    '  },',
    '};',
  ].join('\n');

  it('reads and writes version and versionCode, touching nothing else', () => {
    assert.deepEqual(readAppConfig(src), { version: '1.1.0', versionCode: 2 });
    const out = writeAppConfig(src, { version: '1.2.0', versionCode: 3 });
    assert.deepEqual(readAppConfig(out), { version: '1.2.0', versionCode: 3 });
    assert.equal(out.replace("'1.2.0'", "'1.1.0'").replace('versionCode: 3', 'versionCode: 2'), src);
  });

  it('refuses a file with none or two of either line', () => {
    assert.throws(() => readAppConfig(src.replace('    versionCode: 2,\n', '')), /exactly one versionCode/);
    assert.throws(() => readAppConfig(`${src}\nconst x = {\n  version: '0.0.1',\n};`), /exactly one version:/);
  });

  it('the real app/app.config.ts has exactly one of each', () => {
    const real = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../app/app.config.ts'), 'utf8');
    const { version, versionCode } = readAppConfig(real);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.ok(versionCode >= 1);
  });
});

describe('cli (on a scratch git repo)', () => {
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.mjs');
  const repo = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-release-'));
    const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    run('init', '-q', '-b', 'main');
    run('config', 'user.email', 'test@example.test');
    run('config', 'user.name', 'Test');
    // Independent of the developer's global git config (signing, annotated tags)
    for (const [k, v] of [['commit.gpgsign', 'false'], ['tag.gpgsign', 'false'], ['tag.forceSignAnnotated', 'false']]) run('config', k, v);
    fs.mkdirSync(path.join(dir, 'app'));
    const commit = (subject, files = {}) => {
      for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
      fs.writeFileSync(path.join(dir, 'touch'), subject);
      run('add', '-A');
      run('commit', '-q', '-m', subject);
    };
    const config = (v, code) => `const c = {\n  version: '${v}',\n  android: {\n    versionCode: ${code},\n  },\n};\n`;
    const node = (...args) => execFileSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', RUNNER_TEMP: dir } });
    return { dir, run, commit, config, node };
  };

  it('prepare: no tag yet → commits since the last version change; bumps and writes the changelog', () => {
    const r = repo();
    r.commit('app: first thing (#1)', { 'app/app.config.ts': r.config('1.0.0', 1) });
    r.commit('app: version 1.1.0 (#2)', { 'app/app.config.ts': r.config('1.1.0', 2) });
    r.commit('fix(app): a fix (#3)');
    r.commit('docs: words (#4)');
    const out = r.node('prepare');
    assert.match(out, /version=1\.1\.1/);
    assert.match(out, /version_code=3/);
    assert.deepEqual(readAppConfig(fs.readFileSync(path.join(r.dir, 'app/app.config.ts'), 'utf8')), { version: '1.1.1', versionCode: 3 });
    const changelog = fs.readFileSync(path.join(r.dir, 'CHANGELOG.md'), 'utf8');
    assert.match(changelog, /- fix\(app\): a fix \(#3\)/);
    assert.doesNotMatch(changelog, /first thing|docs: words|version 1\.1\.0/);
  });

  it('prepare: counts from the latest tag; refuses with nothing new, or a version behind the tag', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 2) });
    r.run('tag', 'v1.1.0');
    assert.throws(() => r.node('prepare'), /No commits since v1\.1\.0/);
    r.commit('server: a feature (#2)');
    assert.match(r.node('prepare', '--bump', 'auto'), /version=1\.2\.0/);
    r.run('checkout', '-q', '--', '.');
    r.run('tag', 'v1.4.0');
    r.commit('fix: later (#3)');
    assert.throws(() => r.node('prepare'), /lower than the latest tag v1\.4\.0/);
  });

  it('check-publish: a release squash publishes; anything else is a no-op; inconsistencies fail', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 2) });
    r.run('tag', 'v1.1.0');
    r.commit('app: feature (#2)');
    assert.match(r.node('check-publish', '--mode', 'push', '--subject', 'app: feature (#2)'), /release=false/);
    r.node('prepare');
    r.run('add', '-A');
    r.run('commit', '-q', '-m', 'release: v1.2.0 (#3)');
    const ok = r.node('check-publish', '--mode', 'push', '--subject', 'release: v1.2.0 (#3)');
    assert.match(ok, /release=true/);
    assert.match(ok, /tag=v1\.2\.0/);
    assert.throws(() => r.node('check-publish', '--mode', 'push', '--subject', 'release: v1.3.0 (#3)'), /says v1\.3\.0/);
    assert.match(r.node('notes', '--version', '1.2.0'), /### Features/);
    r.run('tag', 'v1.2.0');
    assert.throws(() => r.node('check-publish', '--mode', 'dispatch'), /already exists/);
  });

  it('check-publish: refuses a versionCode that did not rise past the latest tag', () => {
    const r = repo();
    r.commit('app: base (#1)', { 'app/app.config.ts': r.config('1.1.0', 2) });
    r.run('tag', 'v1.1.0');
    r.commit('release: v1.2.0 (#2)', { 'app/app.config.ts': r.config('1.2.0', 2), 'CHANGELOG.md': '## v1.2.0 (d)\n\n- x\n' });
    assert.throws(() => r.node('check-publish', '--mode', 'push', '--subject', 'release: v1.2.0 (#2)'), /versionCode 2 is not higher/);
  });
});
