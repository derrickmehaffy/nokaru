// Config plugin: a release build refuses dev config.
//
// The Gradle release build (assemble/bundle/package…Release, and the JS bundle task)
// fails before anything is built or bundled when:
//   - EXPO_PUBLIC_SERVER_URL in the build environment is not exactly https://api.nokaru.app;
//   - any dev flag is set: NOKARU_ALLOW_DEV_HTTP, EXPO_PUBLIC_ALLOW_DEV_HTTP, NOKARU_DEV_CLIENT, NOKARU_HC_DEV_WRITE;
//   - an app/.env file exists that Expo's bundler would read: .env, .env.local, .env.*.local,
//     .env.production*, .env.development*. The repo tracks no app/.env, so any of them is
//     local config; the environment check alone would miss a dev URL or flag kept there;
//   - the Gradle configuration cache is requested (see below);
//   - prebuild itself ran with a dev flag or another server URL. NOKARU_DEV_CLIENT and
//     NOKARU_ALLOW_DEV_HTTP take effect at prebuild (the dev-client scheme, the cleartext
//     network config), so this plugin records them as they were at prebuild into the
//     generated Gradle, and a clean Gradle environment can't hide them.
// Each case has its own message. Debug builds are unchanged (the check only runs when a
// release task is in the task graph). See docs/release-checklist.md §2.
//
// `gradle.taskGraph.whenReady` does not run on a configuration-cache hit, so the cache must
// stay off for release builds, and the guard enforces it: with the cache requested
// (--configuration-cache, or org.gradle.configuration-cache=true), a release graph is
// refused. That check throws while the task graph is built, during configuration, so no
// cache entry is ever stored for a release graph and a later hit can't skip the guard.
// Debug builds may still use the cache.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// nokaru: release guard';
const END_MARKER = '// nokaru: release guard end';
const RELEASE_SERVER_URL = 'https://api.nokaru.app';
// NOKARU_QA: a qa prebuild (withQaBuildType.js) allows dev-host cleartext in the shared manifest,
// so a release from it is refused like one from a dev-client prebuild.
const DEV_FLAGS = ['NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_DEV_CLIENT', 'NOKARU_HC_DEV_WRITE', 'NOKARU_QA'];

/** A Groovy single-quoted string literal (no `$` interpolation in single quotes). */
const groovyString = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

/**
 * Groovy: a closure, named `name`, that says whether the configuration cache is on: the start
 * parameter (Gradle 8 and 9), else its Option value, else the Gradle property. Shared with the qa
 * guard (withQaBuildType.js), which refuses the cache for the same reason.
 */
const configCacheClosure = (name) => `// Whether the configuration cache is on: the start parameter (Gradle 8 and 9), else its
// Option value, else the Gradle property.
def ${name} = { ->
    def sp = gradle.startParameter
    def requested = null
    try {
        requested = sp.configurationCacheRequested
    } catch (Throwable ignored) {
    }
    if (!(requested instanceof Boolean)) {
        try {
            def v = sp.configurationCache
            requested = (v instanceof Boolean) ? v : v?.get()
        } catch (Throwable ignored) {
        }
    }
    if (requested instanceof Boolean) return requested
    def prop = providers.gradleProperty('org.gradle.configuration-cache')
        .orElse(providers.gradleProperty('org.gradle.unsafe.configuration-cache'))
        .getOrElse('false')
    return prop.toString().trim().equalsIgnoreCase('true')
}`;

/** What was wrong with the environment prebuild ran in, as messages. */
function prebuildProblems(env) {
  const problems = [];
  const url = env.EXPO_PUBLIC_SERVER_URL;
  if (url !== RELEASE_SERVER_URL) {
    problems.push(
      `At prebuild, EXPO_PUBLIC_SERVER_URL was ${url === undefined ? 'not set' : `'${url}'`}: ` +
        `a release needs exactly ${RELEASE_SERVER_URL}. Run prebuild again (--clean) in the release shell.`,
    );
  }
  for (const flag of DEV_FLAGS) {
    if (env[flag] !== undefined) {
      problems.push(`At prebuild, ${flag} was set: it is a dev-only flag. Unset it and run prebuild again (--clean).`);
    }
  }
  return problems;
}

// Groovy. No `${…}` in the Groovy itself (this is a JS template literal), and regex
// backslashes are doubled.
const guard = (recorded) => `
${MARKER}: a release build refuses dev config (app/plugins/withReleaseGuard.js).
// Recorded when this file was generated (prebuild); a release build refuses these too.
def nokaruPrebuildProblems = [${recorded.map(groovyString).join(', ')}]
// Note: whenReady does not run on a configuration-cache hit. So a release build refuses the
// cache (below): the check throws while the task graph is built, during configuration, so
// no cache entry is ever stored for a release graph and a later hit can't skip this guard.
${configCacheClosure('nokaruConfigCacheOn')}
gradle.taskGraph.whenReady { graph ->
    // The app's own tasks: a qa build (withQaBuildType.js) builds the libraries' release
    // variants (matchingFallbacks), whose task names contain Release too.
    def appTasks = graph.allTasks.findAll { t -> t.project == project }
    def releaseTask = appTasks.find { t ->
        def n = t.name
        (n.startsWith('assemble') || n.startsWith('bundle') || n.startsWith('package') || n.startsWith('createBundle')) && n.contains('Release')
    }
    if (releaseTask != null) {
        def problems = []
        problems.addAll(nokaruPrebuildProblems)
        // Never a qa task in a release graph (withQaBuildType.js): the qa type is debug-signed
        def qaTask = appTasks.find { t -> t.name ==~ /.*[a-z]Qa([A-Z].*)?/ }
        if (qaTask != null) {
            problems << ("A release build can't include a qa task (" + qaTask.path + "). Build qa on its own.")
        }
        if (nokaruConfigCacheOn()) {
            problems << "The configuration cache must stay off for release builds: the guard only runs when the task graph is built."
        }
        def url = System.getenv('EXPO_PUBLIC_SERVER_URL')
        if (url != '${RELEASE_SERVER_URL}') {
            problems << ("EXPO_PUBLIC_SERVER_URL is " + (url == null ? "not set" : "'" + url + "'") +
                ": a release build needs exactly ${RELEASE_SERVER_URL}. Export it in the shell that runs Gradle.")
        }
        ${JSON.stringify(DEV_FLAGS).replace(/"/g, "'")}.each { flag ->
            if (System.getenv(flag) != null) {
                problems << (flag + " is set: it is a dev-only flag. Unset it for a release build.")
            }
        }
        def appDir = rootProject.projectDir.parentFile
        def envFiles = (appDir.listFiles() ?: []).findAll { f ->
            f.isFile() && (f.name ==~ /\\.env/ || f.name ==~ /\\.env.*\\.local/ || f.name ==~ /\\.env\\.production.*/ || f.name ==~ /\\.env\\.development.*/)
        }.collect { f -> 'app/' + f.name }
        if (!envFiles.isEmpty()) {
            problems << (envFiles.sort().join(', ') + " exists: Expo's bundler reads it, so it can put dev config in the release bundle. " +
                "Build from a clean checkout without it.")
        }
        // "CI signs afterwards" (withReleaseSigning.js, SEC-039): only under CI, and with no key at hand
        if (project.findProperty('NOKARU_UNSIGNED_RELEASE') == 'true') {
            if (System.getenv('CI') != 'true') {
                problems << "NOKARU_UNSIGNED_RELEASE is for CI, which signs the APK in a separate job (release-apk.yml). Build signed locally."
            }
            def keyProps = ['NOKARU_UPLOAD_STORE_FILE', 'NOKARU_UPLOAD_STORE_PASSWORD', 'NOKARU_UPLOAD_KEY_ALIAS', 'NOKARU_UPLOAD_KEY_PASSWORD'].findAll { project.hasProperty(it) }
            if (!keyProps.isEmpty()) {
                problems << ("An unsigned build must not have the signing key at hand, but " + keyProps.join(', ') + " is set.")
            }
        }
        if (!problems.isEmpty()) {
            throw new GradleException("Release build refused:\\n - " + problems.join("\\n - "))
        }
    }
}
${END_MARKER}
`;

/**
 * Appends the guard, or replaces an earlier one (prebuild without --clean keeps the file,
 * and the recorded prebuild environment must be this run's).
 */
function applyReleaseGuard(gradle, env = process.env) {
  let base = gradle;
  const start = base.indexOf(`\n${MARKER}`);
  if (start !== -1) {
    const end = base.indexOf(END_MARKER, start);
    base = end === -1 ? base.slice(0, start) : base.slice(0, start) + base.slice(end + END_MARKER.length + 1);
  }
  return base + guard(prebuildProblems(env));
}

const withReleaseGuard = (config) =>
  withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyReleaseGuard(cfg.modResults.contents);
    return cfg;
  });

module.exports = withReleaseGuard;
module.exports.applyReleaseGuard = applyReleaseGuard;
module.exports.prebuildProblems = prebuildProblems;
module.exports.RELEASE_SERVER_URL = RELEASE_SERVER_URL;
module.exports.DEV_FLAGS = DEV_FLAGS;
module.exports.configCacheClosure = configCacheClosure;
module.exports.groovyString = groovyString;
