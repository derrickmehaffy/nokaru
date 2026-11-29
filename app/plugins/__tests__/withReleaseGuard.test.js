const fs = require('fs');
const path = require('path');
const { applyReleaseGuard, DEV_FLAGS, RELEASE_SERVER_URL } = require('../withReleaseGuard');
const { applyReleaseSigning } = require('../withReleaseSigning');

const template = fs.readFileSync(path.join(__dirname, 'fixtures/app.build.gradle'), 'utf8');

describe('withReleaseGuard', () => {
  const out = applyReleaseGuard(template);
  const guard = out.slice(template.length);

  it('appends the guard and leaves the template as it was', () => {
    expect(out.startsWith(template)).toBe(true);
    expect(guard).toContain('// nokaru: release guard');
  });

  it('runs only when a release task is in the graph, before any task runs (debug builds unaffected)', () => {
    expect(guard).toContain('gradle.taskGraph.whenReady');
    expect(guard).toMatch(/def releaseTask = graph\.allTasks\.find/);
    expect(guard).toContain("n.contains('Release')");
    for (const prefix of ['assemble', 'bundle', 'package', 'createBundle']) expect(guard).toContain(`n.startsWith('${prefix}')`);
    expect(guard).toMatch(/if \(releaseTask != null\) \{/);
    // Nothing throws outside that branch.
    const before = guard.slice(0, guard.indexOf('if (releaseTask != null)'));
    expect(before).not.toContain('throw');
  });

  it('refuses a server URL other than exactly https://api.nokaru.app, saying which', () => {
    expect(RELEASE_SERVER_URL).toBe('https://api.nokaru.app');
    expect(guard).toContain("System.getenv('EXPO_PUBLIC_SERVER_URL')");
    expect(guard).toContain("if (url != 'https://api.nokaru.app')");
    expect(guard).toContain('"EXPO_PUBLIC_SERVER_URL is " + (url == null ? "not set"');
    expect(guard).toContain('a release build needs exactly https://api.nokaru.app');
  });

  it('refuses each dev flag when it is set, naming it', () => {
    expect(DEV_FLAGS).toEqual(['NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_DEV_CLIENT', 'NOKARU_HC_DEV_WRITE']);
    expect(guard).toContain("['NOKARU_ALLOW_DEV_HTTP','EXPO_PUBLIC_ALLOW_DEV_HTTP','NOKARU_DEV_CLIENT','NOKARU_HC_DEV_WRITE'].each { flag ->");
    expect(guard).toContain('if (System.getenv(flag) != null)');
    expect(guard).toContain('flag + " is set: it is a dev-only flag. Unset it for a release build."');
  });

  it('refuses any app/.env*.local file, naming it', () => {
    expect(guard).toContain('def appDir = rootProject.projectDir.parentFile');
    // The Groovy regex, with its backslashes intact.
    expect(guard).toContain('f.name ==~ /\\.env.*\\.local/');
    const re = /^\.env.*\.local$/;
    for (const name of ['.env.local', '.env.production.local', '.env.development.local']) expect(re.test(name)).toBe(true);
    for (const name of ['.env', '.env.production', 'env.local', '.env.local.bak']) expect(re.test(name)).toBe(false);
    expect(guard).toContain("exists: Expo's bundler reads it");
    expect(guard).toContain('Build from a clean checkout without it.');
  });

  it('collects every problem into one GradleException', () => {
    expect(guard.match(/throw new GradleException/g)).toHaveLength(1);
    expect(guard).toContain('throw new GradleException("Release build refused:\\n - " + problems.join("\\n - "))');
  });

  it('has no JS template leftovers', () => {
    expect(guard).not.toContain('${');
    expect(guard).not.toContain('undefined');
  });

  it('is idempotent and composes with withReleaseSigning in either order', () => {
    expect(applyReleaseGuard(out)).toBe(out);
    const both = applyReleaseGuard(applyReleaseSigning(template));
    expect(both).toContain('// nokaru: release signing');
    expect(both).toContain('// nokaru: release guard');
    expect(applyReleaseSigning(applyReleaseGuard(template))).toContain('// nokaru: release guard');
  });
});
