// Run with: node --test scripts/release-workflow.test.mjs
// The shape of .github/workflows/release-apk.yml that security depends on (SEC-039, SEC-077): sign
// signs only after verify-manifest, which checks the manifest on its own runner with no secret.
// And android-ci.yml's PR-time check of the release manifest (#1024).
// Read as text, no YAML library (as elsewhere in this repo): jobs are the 2-space keys under `jobs:`.
// Kept in scripts/ so CI runs it with the full checkout (repo-hygiene: scripts/*.test.mjs).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WORKFLOW = readFileSync(new URL('../.github/workflows/release-apk.yml', import.meta.url), 'utf8');

/** `{ <job>: <its lines, as text> }` for the jobs under `jobs:`. */
export function jobs(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === 'jobs:');
  if (start < 0) throw new Error('no jobs: block');
  const out = {};
  let name = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break; // the next top-level key
    const m = /^ {2}([\w-]+):\s*$/.exec(line);
    if (m) {
      name = m[1];
      out[name] = [];
    } else if (name) out[name].push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n')]));
}

/** A job's `needs`, as a list. */
export function needs(job) {
  const m = /^ {4}needs:\s*(.+)$/m.exec(job);
  if (!m) return [];
  const v = m[1].trim();
  return v.startsWith('[') ? v.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean) : [v];
}

/** A job's own `permissions:` block as `{ scope: level }` (a one-line value as `{ '*': value }`). */
export function permissions(job) {
  const lines = job.split('\n');
  const i = lines.findIndex((l) => /^ {4}permissions:/.test(l));
  if (i < 0) return null;
  const inline = /^ {4}permissions:\s*(\S.*)$/.exec(lines[i]);
  if (inline) return { '*': inline[1].trim() };
  const out = {};
  for (const l of lines.slice(i + 1)) {
    const m = /^ {6}([\w-]+):\s*([\w-]+)/.exec(l);
    if (!m) break;
    out[m[1]] = m[2];
  }
  return out;
}

const J = jobs(WORKFLOW);

describe('release-apk.yml (SEC-039, SEC-077)', () => {
  it('has build, verify-manifest and sign', () => {
    for (const j of ['build', 'verify-manifest', 'sign']) assert.ok(J[j], j);
  });

  it('sign needs build and verify-manifest', () => {
    assert.deepEqual(needs(J.sign).sort(), ['build', 'verify-manifest']);
  });

  it('verify-manifest needs build, has no secret, no environment and a read-only token', () => {
    const v = J['verify-manifest'];
    assert.deepEqual(needs(v), ['build']);
    assert.doesNotMatch(v, /secrets\./);
    assert.doesNotMatch(v, /^ {4}environment:/m);
    assert.deepEqual(permissions(v), { contents: 'read' });
  });

  it('verify-manifest checks the artifact against build\'s sha256 before reading it, failing closed', () => {
    const v = J['verify-manifest'];
    assert.match(v, /EXPECTED: \$\{\{ needs\.build\.outputs\.apk_sha256 \}\}/);
    assert.match(v, /\[\[ "\$EXPECTED" =~ \^\[0-9a-f\]\{64\}\$ \]\] \|\| \[ "\$actual" != "\$EXPECTED" \]/);
    assert.ok(v.indexOf('apk_sha256') < v.indexOf('manifest-check.mjs'), 'sha256 checked first');
  });

  it('verify-manifest runs main\'s checker and list, from the workflow\'s commit, with no token left', () => {
    const v = J['verify-manifest'];
    assert.match(v, /ref: \$\{\{ github\.workflow_sha \}\}\n\s+path: \.gate-tools\n\s+sparse-checkout: scripts\/release\n\s+persist-credentials: false/);
    assert.match(v, /node \.gate-tools\/scripts\/release\/manifest-check\.mjs /);
    assert.match(v, /--within \.gate-tools\/scripts\/release\/manifest-allowlist\.json/);
    // From the built commit: only the allow-list file, never code
    assert.match(v, /sparse-checkout: scripts\/release\/manifest-allowlist\.json\n\s+sparse-checkout-cone-mode: false\n\s+persist-credentials: false/);
    assert.doesNotMatch(v, /node \.release-list/);
    assert.equal((v.match(/persist-credentials: false/g) ?? []).length, (v.match(/actions\/checkout@/g) ?? []).length);
  });

  it('verify-manifest requires the built commit to be a full sha and, in a release, inputs.ref, before reading its list', () => {
    const v = J['verify-manifest'];
    assert.match(v, /COMMIT: \$\{\{ needs\.build\.outputs\.commit \}\}\n\s+REF: \$\{\{ inputs\.ref \}\}/);
    assert.match(v, /if ! \[\[ "\$COMMIT" =~ \^\[0-9a-f\]\{40\}\$ \]\]; then/);
    assert.match(v, /if \[ -n "\$REF" \] && \[ "\$COMMIT" != "\$REF" \]; then\n\s+echo "::error::[^"]*"\n\s+exit 1/);
    assert.ok(v.indexOf('"$COMMIT" != "$REF"') < v.indexOf('path: .release-list'), 'checked before the checkout');
  });

  it('sign stays the only job with a secret or the release environment', () => {
    for (const [name, job] of Object.entries(J)) {
      if (name === 'sign') continue;
      assert.doesNotMatch(job, /secrets\./, name);
      assert.doesNotMatch(job, /^ {4}environment:/m, name);
    }
    assert.match(J.sign, /^ {4}environment: release$/m);
  });

  it('every artifact outlives a slow approval: 7 days or more (1.9.6 waited 3.5 days)', () => {
    const uploads = WORKFLOW.split(/^\s+- uses: actions\/upload-artifact@/m).slice(1).map((s) => s.split(/^\s+- /m)[0]);
    assert.ok(uploads.length >= 2, 'the unsigned and the signed APK');
    for (const u of uploads) {
      const name = /^\s+name: (\S+)$/m.exec(u)?.[1];
      const days = Number(/^\s+retention-days: (\d+)$/m.exec(u)?.[1]);
      assert.ok(days >= 7, `${name} keeps ${days} days`);
    }
  });
});

describe('android-ci.yml: the release manifest is checked on PRs (#1024)', () => {
  const job = jobs(readFileSync(new URL('../.github/workflows/android-ci.yml', import.meta.url), 'utf8'))['app-native-tests'];
  const at = (text) => job.indexOf(text);

  it('app-native-tests runs the check after the prebuild and the Gradle wrapper check', () => {
    assert.ok(job, 'app-native-tests');
    assert.ok(at('name: Prebuild') >= 0 && at('wrapper-validation') > at('name: Prebuild'));
    assert.ok(at('name: Release manifest matches the allow-list') > at('wrapper-validation'));
  });

  it('it reads the packaged RELEASE manifest and checks it against the allow-list, failing the job', () => {
    const step = job.slice(at('name: Release manifest matches the allow-list'), at('name: Native module unit tests'));
    assert.match(step, /\.\/gradlew --no-daemon --no-configuration-cache :app:processReleaseManifestForPackage/);
    // The release guard checks this graph too (#1026's first run): the step needs the release URL
    assert.match(step, /env:\n\s+EXPO_PUBLIC_SERVER_URL: https:\/\/api\.nokaru\.app\n\s+run: \|/);
    assert.match(step, /packaged_manifests\/release/);
    assert.match(step, /node \.\.\/\.\.\/scripts\/release\/manifest-check\.mjs "\$manifest" --allowlist \.\.\/\.\.\/scripts\/release\/manifest-allowlist\.json/);
    assert.match(step, /if \[ -z "\$manifest" \]; then[\s\S]*?exit 1/);
    assert.match(step, /if ! node [^\n]*\n[\s\S]*?exit 1/);
    assert.match(step, /if: steps\.changed\.outputs\.run == 'true'|run == 'true'/);
  });

  it('a change to the allow-list or the checker triggers it', () => {
    const filter = /git diff --name-only "\$BASE" HEAD -- ([^|]*)\|/.exec(job)?.[1] ?? '';
    for (const path of ['app/modules', 'app/plugins', 'app/package-lock.json', 'app/app.config.ts', 'scripts/release/manifest-allowlist.json', 'scripts/release/manifest-check.mjs']) {
      assert.ok(filter.split(/\s+/).includes(path), path);
    }
  });

  it('the prebuild uses the release server URL', () => {
    assert.match(job, /name: Prebuild\n\s+# [^\n]*\n\s+# [^\n]*\n\s+env:\n\s+EXPO_PUBLIC_SERVER_URL: https:\/\/api\.nokaru\.app/);
  });
});

describe('the parsers', () => {
  const text = 'on: push\njobs:\n  a:\n    needs: b\n    permissions:\n      contents: read\n      id-token: write\n    steps: []\n  b-c:\n    needs: [a, d]\n    permissions: read-all\nenv:\n  X: 1\n';
  it('reads jobs, needs and permissions', () => {
    const j = jobs(text);
    assert.deepEqual(Object.keys(j), ['a', 'b-c']);
    assert.deepEqual(needs(j.a), ['b']);
    assert.deepEqual(needs(j['b-c']), ['a', 'd']);
    assert.deepEqual(permissions(j.a), { contents: 'read', 'id-token': 'write' });
    assert.deepEqual(permissions(j['b-c']), { '*': 'read-all' });
    assert.equal(permissions('    steps: []'), null);
    assert.deepEqual(needs('    steps: []'), []);
  });
  it('throws without a jobs block', () => assert.throws(() => jobs('on: push\n'), /no jobs/));
});
