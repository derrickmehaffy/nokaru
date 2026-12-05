const fs = require('fs');
const path = require('path');
const { applyReleaseGuard, DEV_FLAGS, prebuildProblems, RELEASE_SERVER_URL } = require('../withReleaseGuard');
const { applyReleaseSigning } = require('../withReleaseSigning');

const template = fs.readFileSync(path.join(__dirname, 'fixtures/app.build.gradle'), 'utf8');

/** A clean release prebuild environment. */
const RELEASE_ENV = { EXPO_PUBLIC_SERVER_URL: 'https://api.nokaru.app' };

describe('withReleaseGuard', () => {
  const out = applyReleaseGuard(template, RELEASE_ENV);
  const guard = out.slice(template.length);

  it('appends the guard and leaves the template as it was', () => {
    expect(out.startsWith(template)).toBe(true);
    expect(guard).toContain('// nokaru: release guard');
  });

  it('runs only when a release task is in the graph, before any task runs (debug builds unaffected)', () => {
    expect(guard).toContain('gradle.taskGraph.whenReady');
    expect(guard).toContain('def appTasks = graph.allTasks.findAll { t -> t.project == project }');
    expect(guard).toMatch(/def releaseTask = appTasks\.find/);
    expect(guard).toContain("n.contains('Release')");
    for (const prefix of ['assemble', 'bundle', 'package', 'createBundle']) expect(guard).toContain(`n.startsWith('${prefix}')`);
    expect(guard).toMatch(/if \(releaseTask != null\) \{/);
    // Nothing throws outside that branch (no throw statement; a catch of Throwable is fine).
    const before = guard.slice(0, guard.indexOf('if (releaseTask != null)'));
    expect(before).not.toMatch(/\bthrow\s/);
  });

  it('refuses a server URL other than exactly https://api.nokaru.app, saying which', () => {
    expect(RELEASE_SERVER_URL).toBe('https://api.nokaru.app');
    expect(guard).toContain("System.getenv('EXPO_PUBLIC_SERVER_URL')");
    expect(guard).toContain("if (url != 'https://api.nokaru.app')");
    expect(guard).toContain('"EXPO_PUBLIC_SERVER_URL is " + (url == null ? "not set"');
    expect(guard).toContain('a release build needs exactly https://api.nokaru.app');
  });

  it('refuses each dev flag when it is set, naming it', () => {
    expect(DEV_FLAGS).toEqual(['NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_DEV_CLIENT', 'NOKARU_HC_DEV_WRITE', 'NOKARU_QA']);
    expect(guard).toContain("['NOKARU_ALLOW_DEV_HTTP','EXPO_PUBLIC_ALLOW_DEV_HTTP','NOKARU_DEV_CLIENT','NOKARU_HC_DEV_WRITE','NOKARU_QA'].each { flag ->");
    expect(guard).toContain('if (System.getenv(flag) != null)');
    expect(guard).toContain('flag + " is set: it is a dev-only flag. Unset it for a release build."');
  });

  it('refuses any app/.env file the bundler reads, naming it', () => {
    expect(guard).toContain('def appDir = rootProject.projectDir.parentFile');
    // The Groovy regexes, with their backslashes intact.
    for (const re of ['/\\.env/', '/\\.env.*\\.local/', '/\\.env\\.production.*/', '/\\.env\\.development.*/']) {
      expect(guard).toContain(`f.name ==~ ${re}`);
    }
    // The same patterns as JS, full-match like Groovy's ==~.
    const refused = (name) => [/^\.env$/, /^\.env.*\.local$/, /^\.env\.production.*$/, /^\.env\.development.*$/].some((r) => r.test(name));
    for (const name of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development', '.env.development.local']) {
      expect(refused(name)).toBe(true);
    }
    for (const name of ['env.local', '.envrc', '.env.example', '.env.test']) expect(refused(name)).toBe(false);
    expect(guard).toContain("exists: Expo's bundler reads it");
    expect(guard).toContain('Build from a clean checkout without it.');
  });

  it('records a clean prebuild as no problems', () => {
    expect(prebuildProblems(RELEASE_ENV)).toEqual([]);
    expect(guard).toContain('def nokaruPrebuildProblems = []');
    expect(guard).toContain('problems.addAll(nokaruPrebuildProblems)');
    // Recorded outside whenReady, but only refused inside the release branch.
    const release = guard.slice(guard.indexOf('if (releaseTask != null)'));
    expect(release).toContain('problems.addAll(nokaruPrebuildProblems)');
  });

  it('records dev flags and the server URL as they were at prebuild, so a release refuses them', () => {
    const env = { EXPO_PUBLIC_SERVER_URL: 'http://10.0.2.2:1341', NOKARU_DEV_CLIENT: '1', NOKARU_ALLOW_DEV_HTTP: '' };
    const g = applyReleaseGuard(template, env).slice(template.length);
    const line = g.split('\n').find((l) => l.startsWith('def nokaruPrebuildProblems = '));
    expect(line).toContain("'At prebuild, EXPO_PUBLIC_SERVER_URL was \\'http://10.0.2.2:1341\\': a release needs exactly https://api.nokaru.app.");
    expect(line).toContain("'At prebuild, NOKARU_ALLOW_DEV_HTTP was set: it is a dev-only flag.");
    expect(line).toContain("'At prebuild, NOKARU_DEV_CLIENT was set: it is a dev-only flag.");
    expect(line).not.toContain('EXPO_PUBLIC_ALLOW_DEV_HTTP');
    expect(prebuildProblems({})).toEqual([expect.stringContaining('At prebuild, EXPO_PUBLIC_SERVER_URL was not set')]);
  });

  it('writes recorded values as single-quoted Groovy strings, so $ and quotes stay literal', () => {
    const env = { EXPO_PUBLIC_SERVER_URL: "http://x/${evil}'\\" };
    const g = applyReleaseGuard(template, env).slice(template.length);
    const line = g.split('\n').find((l) => l.startsWith('def nokaruPrebuildProblems = '));
    // Undo the single-quote escaping as Groovy reads it: the message comes back exactly.
    const literal = line.slice(line.indexOf("['") + 2, line.lastIndexOf("']"));
    expect(literal.replace(/\\(.)/g, '$1')).toBe(prebuildProblems(env)[0]);
    expect(literal).toContain('${evil}');
    expect(line).not.toMatch(/"/);
  });

  it('replaces an earlier guard rather than keeping a stale recording', () => {
    const dev = applyReleaseGuard(template, { NOKARU_DEV_CLIENT: '1' });
    const again = applyReleaseGuard(dev, RELEASE_ENV);
    expect(again).toBe(out);
    expect(again.match(/\/\/ nokaru: release guard:/g)).toHaveLength(1);
  });

  it('notes that whenReady does not run on a configuration-cache hit', () => {
    expect(guard).toContain('whenReady does not run on a configuration-cache hit');
  });

  it('refuses a release build when the configuration cache is requested, with the clear message', () => {
    // The start parameter first (public in Gradle 8 and 9), then its Option value, then the property.
    expect(guard).toContain('def nokaruConfigCacheOn = { ->');
    expect(guard).toContain('requested = sp.configurationCacheRequested');
    expect(guard).toContain('def v = sp.configurationCache');
    expect(guard).toContain("providers.gradleProperty('org.gradle.configuration-cache')");
    expect(guard).toContain("providers.gradleProperty('org.gradle.unsafe.configuration-cache')");
    // Inside the release branch, as one more problem in the one exception.
    const branch = guard.slice(guard.indexOf('if (releaseTask != null) {'));
    expect(branch).toContain('if (nokaruConfigCacheOn()) {');
    expect(branch).toContain(
      'problems << "The configuration cache must stay off for release builds: the guard only runs when the task graph is built."',
    );
    expect(guard.match(/throw new GradleException/g)).toHaveLength(1);
    // Reading the setting never throws by itself (a missing property on another Gradle version is caught).
    const before = guard.slice(0, guard.indexOf('if (releaseTask != null)'));
    expect(before).not.toMatch(/\bthrow\s/);
    expect(before.match(/catch \(Throwable ignored\)/g)).toHaveLength(2);
  });

  it('explains why a cache hit can never skip the guard', () => {
    expect(guard).toContain('throws while the task graph is built');
    expect(guard).toContain('no cache entry is ever stored for a release graph');
  });

  it('allows an unsigned "CI signs afterwards" build only under CI and with no signing property set', () => {
    expect(guard).toContain("if (project.findProperty('NOKARU_UNSIGNED_RELEASE') == 'true') {");
    expect(guard).toContain("if (System.getenv('CI') != 'true') {");
    expect(guard).toContain('NOKARU_UNSIGNED_RELEASE is for CI, which signs the APK in a separate job');
    for (const p of ['NOKARU_UPLOAD_STORE_FILE', 'NOKARU_UPLOAD_STORE_PASSWORD', 'NOKARU_UPLOAD_KEY_ALIAS', 'NOKARU_UPLOAD_KEY_PASSWORD']) expect(guard).toContain(`'${p}'`);
    expect(guard).toContain('An unsigned build must not have the signing key at hand');
    // Inside the release-task branch, before the single throw
    const branch = guard.slice(guard.indexOf('if (releaseTask != null)'));
    expect(branch.indexOf('NOKARU_UNSIGNED_RELEASE')).toBeLessThan(branch.indexOf('throw new GradleException'));
  });

  it('collects every problem into one GradleException', () => {
    expect(guard.match(/throw new GradleException/g)).toHaveLength(1);
    expect(guard).toContain('throw new GradleException("Release build refused:\\n - " + problems.join("\\n - "))');
  });

  it('has no JS template leftovers', () => {
    expect(guard).not.toContain('${');
    expect(guard).not.toContain('undefined');
    expect(guard.trimEnd().endsWith('// nokaru: release guard end')).toBe(true);
  });

  it('is idempotent and composes with withReleaseSigning in either order', () => {
    expect(applyReleaseGuard(out, RELEASE_ENV)).toBe(out);
    const both = applyReleaseGuard(applyReleaseSigning(template), RELEASE_ENV);
    expect(both).toContain('// nokaru: release signing');
    expect(both).toContain('// nokaru: release guard');
    expect(applyReleaseSigning(applyReleaseGuard(template, RELEASE_ENV))).toContain('// nokaru: release guard');
    // Signing applied after the guard still leaves exactly one guard on a re-run.
    const rerun = applyReleaseGuard(applyReleaseSigning(applyReleaseGuard(template, RELEASE_ENV)), RELEASE_ENV);
    expect(rerun.match(/\/\/ nokaru: release guard:/g)).toHaveLength(1);
  });
});
