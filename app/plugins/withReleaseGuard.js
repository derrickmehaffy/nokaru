// Config plugin: a release build refuses dev config.
//
// The Gradle release build (assemble/bundle/package…Release, and the JS bundle task)
// fails before anything is built or bundled when:
//   - EXPO_PUBLIC_SERVER_URL in the build environment is not exactly https://api.nokaru.app;
//   - any dev flag is set: NOKARU_ALLOW_DEV_HTTP, EXPO_PUBLIC_ALLOW_DEV_HTTP, NOKARU_DEV_CLIENT, NOKARU_HC_DEV_WRITE;
//   - any app/.env*.local file exists. Expo's bundler reads .env.local itself, so the
//     environment check alone would miss a dev server URL or dev flag kept there.
// Each case has its own message. Debug builds are unchanged (the check only runs when a
// release task is in the task graph). See docs/release-checklist.md §2.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// nokaru: release guard';
const RELEASE_SERVER_URL = 'https://api.nokaru.app';
const DEV_FLAGS = ['NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_DEV_CLIENT', 'NOKARU_HC_DEV_WRITE'];

// Groovy. No `${…}` here (this is a JS template literal), and regex backslashes are doubled.
const guard = `
${MARKER}: a release build refuses dev config (app/plugins/withReleaseGuard.js).
gradle.taskGraph.whenReady { graph ->
    def releaseTask = graph.allTasks.find { t ->
        def n = t.name
        (n.startsWith('assemble') || n.startsWith('bundle') || n.startsWith('package') || n.startsWith('createBundle')) && n.contains('Release')
    }
    if (releaseTask != null) {
        def problems = []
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
        def envLocal = (appDir.listFiles() ?: []).findAll { f -> f.isFile() && f.name ==~ /\\.env.*\\.local/ }.collect { f -> 'app/' + f.name }
        if (!envLocal.isEmpty()) {
            problems << (envLocal.sort().join(', ') + " exists: Expo's bundler reads it, so it can put dev config in the release bundle. " +
                "Build from a clean checkout without it.")
        }
        if (!problems.isEmpty()) {
            throw new GradleException("Release build refused:\\n - " + problems.join("\\n - "))
        }
    }
}
`;

function applyReleaseGuard(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  return gradle + guard;
}

const withReleaseGuard = (config) =>
  withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyReleaseGuard(cfg.modResults.contents);
    return cfg;
  });

module.exports = withReleaseGuard;
module.exports.applyReleaseGuard = applyReleaseGuard;
module.exports.RELEASE_SERVER_URL = RELEASE_SERVER_URL;
module.exports.DEV_FLAGS = DEV_FLAGS;
