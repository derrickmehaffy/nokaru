// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTitle, desiredLabels, planLabels, lastAddedBy, bodyIsBreaking, commandMessage, TYPES, SCOPES } from './pr-title.mjs';

describe('parseTitle: valid titles', () => {
  for (const title of [
    'feat(app): daily steps from health connect',
    'fix(server): a session\'s gymId must be one of the user\'s gyms',
    'fix(server): /api/health reports the commit of the running build',
    'docs: release checklist covers the signing key',
    'feat(server)!: remove the v0 sync cursor',
    'refactor!: rename the profile store',
    'release: v1.2.0',
    'chore(deps): bump astro to 7.5.0',
    'ci: pr title and label checks, label definitions, ruleset proposal',
    'revert: feat(app): daily steps',
    'perf(shared): cache the exercise library index',
    'fix(app): `nokaru://` links only navigate',
    'fix: 3 fixes to the offline queue',
    'fix(app): APK install note',
    'feat(mcp): MCP consent copy',
    'docs: AGPL notes for self-hosting',
    'fix(server): HTTP 429 when the estimate budget runs out',
    'fix: CI',
    'docs(site): WCAG notes',
    'fix(app): OTP-code input keeps focus',
    'fix(app): APK/AAB naming',
  ]) {
    it(title, () => {
      const t = parseTitle(title);
      assert.deepEqual(t.errors, []);
      assert.equal(t.ok, true);
    });
  }

  it('parses the parts', () => {
    assert.deepEqual(parseTitle('feat(server)!: remove the v0 cursor'), {
      ok: true, errors: [], type: 'feat', scope: 'server', breaking: true, subject: 'remove the v0 cursor',
    });
    assert.equal(parseTitle('docs: x').scope, null);
  });

  it('every listed type and scope is accepted', () => {
    for (const type of TYPES) assert.equal(parseTitle(`${type}: x`).ok, true, type);
    for (const scope of SCOPES) assert.equal(parseTitle(`fix(${scope}): x`).ok, true, scope);
  });

  it('exactly 72 characters is fine, 73 is not', () => {
    const base = 'fix(app): ';
    assert.equal(parseTitle(base + 'a'.repeat(72 - base.length)).ok, true);
    const long = parseTitle(base + 'a'.repeat(73 - base.length));
    assert.equal(long.ok, false);
    assert.match(long.errors.join(), /73 characters; the limit is 72/);
  });
});

describe('parseTitle: invalid titles', () => {
  const cases = [
    ['app: version 1.1.0 for the test apk', /`app` isn't a type/],
    ['Server: never auto-open the admin', /Use the form/],
    ['feat(App): x', /`App` isn't a scope/],
    ['feat(ui): x', /`ui` isn't a scope/],
    ['feat(): x', /Empty `\(\)`/],
    ['feat(app): Daily steps', /lowercase letter/],
    ['fix(app): A note', /lowercase letter/],
    ['fix(app): APKs install', /lowercase letter/],
    ['fix(app): ABCDEF is too long', /lowercase letter/],
    ['fix(app): Oauth sign-in', /lowercase letter/],
    ['fix(app): OAuth sign-in', /lowercase letter/],
    ['feat(app): daily steps.', /full stop/],
    ['feat(app):daily steps', /Use the form/],
    ['feat(app):  daily steps', /exactly one space/],
    ['feat(app) : daily steps', /Use the form/],
    ['feat(app)!!: x', /Use the form/],
    ['feat(app,server): x', /isn't a scope/],
    ['feature(app): x', /`feature` isn't a type/],
    ['daily steps from health connect', /Use the form/],
    [' feat: x', /spaces at the start or end/],
    ['feat: x ', /spaces at the start or end/],
    ['feat: x\ny', /one line/],
    ['feat: ', /exactly one space|Use the form/],
    ['', /Use the form/],
  ];
  for (const [title, why] of cases) {
    it(JSON.stringify(title), () => {
      const t = parseTitle(title);
      assert.equal(t.ok, false);
      assert.match(t.errors.join(' '), why);
    });
  }

  it('lists every problem, not just the first', () => {
    assert.equal(parseTitle('feat(ui): Daily steps.').errors.length, 3);
  });
});

describe('bodyIsBreaking', () => {
  it('finds a BREAKING CHANGE footer', () => {
    assert.equal(bodyIsBreaking('Text.\n\nBREAKING CHANGE: the cursor format changed'), true);
    assert.equal(bodyIsBreaking('BREAKING-CHANGE: x'), true);
  });
  it('ignores mentions that are not a footer', () => {
    assert.equal(bodyIsBreaking('No BREAKING CHANGE here, as a phrase'), false);
    assert.equal(bodyIsBreaking('breaking change: lowercase'), false);
    assert.equal(bodyIsBreaking(null), false);
  });
});

describe('desiredLabels', () => {
  const cases = [
    ['feat(app): x', 'semver:minor', ['semver:minor', 'area:app']],
    ['fix(server): x', 'semver:patch', ['semver:patch', 'area:server']],
    ['perf: x', 'semver:patch', ['semver:patch']],
    ['feat(server)!: x', 'semver:major', ['semver:major', 'area:server']],
    ['refactor!: x', 'semver:major', ['semver:major', 'changelog:skip']],
    ['docs(site): x', null, ['changelog:skip', 'area:site']],
    ['test: x', null, ['changelog:skip']],
    ['ci: x', null, ['changelog:skip']],
    ['chore(deps): x', null, ['changelog:skip', 'area:deps']],
    ['build: x', null, ['changelog:skip']],
    ['refactor(shared): x', null, ['changelog:skip', 'area:shared']],
    ['revert: x', null, []],
    ['release: v1.2.0', null, ['release']],
    ['Not valid', null, []],
  ];
  for (const [title, semver, labels] of cases) {
    it(title, () => assert.deepEqual(desiredLabels(title, ''), { semver, labels }));
  }
  it('a BREAKING CHANGE footer makes any valid title major', () => {
    assert.deepEqual(desiredLabels('fix(app): x', 'BREAKING CHANGE: y').labels, ['semver:major', 'area:app']);
    assert.deepEqual(desiredLabels('docs: x', 'BREAKING CHANGE: y').labels, ['semver:major', 'changelog:skip']);
  });
});

describe('planLabels', () => {
  const BOT = 'github-actions[bot]';
  const plan = (current, addedBy, title, body = '') => planLabels({ current, addedBy, desired: desiredLabels(title, body) });

  it('adds what the title asks for on a fresh PR', () => {
    assert.deepEqual(plan([], {}, 'feat(app): x'), { add: ['semver:minor', 'area:app'], remove: [] });
  });

  it('nothing to do when the labels already match', () => {
    assert.deepEqual(plan(['semver:minor', 'area:app'], { 'semver:minor': BOT, 'area:app': BOT }, 'feat(app): x'), { add: [], remove: [] });
  });

  it('follows a title edit: swaps its own semver and area labels', () => {
    assert.deepEqual(
      plan(['semver:patch', 'area:app'], { 'semver:patch': BOT, 'area:app': BOT }, 'feat(server): x'),
      { add: ['semver:minor', 'area:server'], remove: ['semver:patch', 'area:app'] },
    );
  });

  it('never overrides a semver label a person set', () => {
    assert.deepEqual(plan(['semver:major'], { 'semver:major': 'owner' }, 'fix(app): x'), { add: ['area:app'], remove: [] });
  });

  it('a hand-set semver label also removes the bot\'s own competing one', () => {
    assert.deepEqual(
      plan(['semver:patch', 'semver:minor'], { 'semver:patch': BOT, 'semver:minor': 'owner' }, 'fix: x'),
      { add: [], remove: ['semver:patch'] },
    );
  });

  it('never removes a label a person added, even a managed one', () => {
    assert.deepEqual(plan(['area:mcp', 'changelog:skip'], { 'area:mcp': 'pm', 'changelog:skip': 'pm' }, 'feat(app): x'), {
      add: ['semver:minor', 'area:app'], remove: [],
    });
  });

  it('leaves unmanaged labels alone', () => {
    assert.deepEqual(plan(['security', 'blocked', 'needs-owner'], { security: BOT }, 'fix: x'), { add: ['semver:patch'], remove: [] });
  });

  it('a semver label with no labeled event that matches the title counts as the bot\'s', () => {
    assert.deepEqual(plan(['semver:minor'], {}, 'feat: x'), { add: [], remove: [] });
  });

  it('a semver label with no labeled event that differs from the title counts as set by hand', () => {
    assert.deepEqual(plan(['semver:patch'], {}, 'feat: x'), { add: [], remove: [] });
    assert.deepEqual(plan(['semver:major'], {}, 'docs: x'), { add: ['changelog:skip'], remove: [] });
  });

  it('a non-semver managed label with no labeled event counts as the bot\'s', () => {
    assert.deepEqual(plan(['area:app'], {}, 'fix(server): x'), { add: ['semver:patch', 'area:server'], remove: ['area:app'] });
  });
});

describe('lastAddedBy', () => {
  it('keeps the last labeled event per label and ignores the rest', () => {
    const events = [
      { event: 'labeled', label: { name: 'semver:minor' }, actor: { login: 'github-actions[bot]' } },
      { event: 'unlabeled', label: { name: 'semver:minor' }, actor: { login: 'owner' } },
      { event: 'labeled', label: { name: 'semver:minor' }, actor: { login: 'owner' } },
      { event: 'renamed', actor: { login: 'owner' } },
      { event: 'labeled', label: { name: 'area:app' }, actor: { login: 'github-actions[bot]' } },
    ];
    assert.deepEqual(lastAddedBy(events), { 'semver:minor': 'owner', 'area:app': 'github-actions[bot]' });
  });
});

describe('SEC-074: a title cannot inject workflow commands', () => {
  const evil = 'fix(app\n::add-mask::x\n): y';

  it('a multi-line title gets only the one-line error; nothing else is parsed from it', () => {
    const t = parseTitle(evil);
    assert.deepEqual(t.errors, ['The title must be one line.']);
    assert.deepEqual([t.ok, t.type, t.scope, t.subject], [false, null, null, null]);
    assert.deepEqual(parseTitle('fix: a\r::warning::b').errors, ['The title must be one line.']);
  });

  it('commandMessage escapes %, CR and LF', () => {
    assert.equal(commandMessage('a%b\r\n::add-mask::x'), 'a%25b%0D%0A::add-mask::x');
    assert.equal(commandMessage('%0A'), '%250A', 'an already-escaped sequence stays literal');
  });

  it('the check prints every error as one ::error line, never a new command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pr-title-'));
    try {
      for (const title of [evil, 'fix(a%0A::add-mask::x): y']) { // the second: a literal %0A the runner would decode
        const event = join(dir, 'event.json');
        writeFileSync(event, JSON.stringify({ pull_request: { number: 1, title, body: '' } }));
        const r = spawnSync(process.execPath, [fileURLToPath(new URL('./pr-title.mjs', import.meta.url)), 'check'],
          { encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_EVENT_PATH: event } });
        assert.equal(r.status, 1, r.stderr);
        const lines = r.stdout.split('\n').filter(Boolean);
        assert.ok(lines.length > 0);
        for (const l of lines) assert.match(l, /^::error title=PR title::/, l);
        assert.doesNotMatch(r.stdout, /^::add-mask/m);
        if (title.includes('%0A')) assert.match(r.stdout, /a%250A::add-mask::x/, 'the % is escaped, so the runner prints it literally');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
