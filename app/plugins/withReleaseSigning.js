// Config plugin: sign release builds with the owner's key, never the debug key.
//
// The key and its passwords live only on the build machine, in
// ~/.gradle/gradle.properties (filled in by the owner, never committed):
//
//   NOKARU_UPLOAD_STORE_FILE=/home/<you>/.android-keys/nokaru-release.jks
//   NOKARU_UPLOAD_STORE_PASSWORD=<password>
//   NOKARU_UPLOAD_KEY_ALIAS=nokaru
//   NOKARU_UPLOAD_KEY_PASSWORD=<password>
//
// Gradle reads them as project properties. If any is missing, every release
// assemble/bundle/package task fails with a clear message. There is no
// fallback to the debug keystore. Debug builds are unchanged.
//
// "CI signs afterwards" mode: -PNOKARU_UNSIGNED_RELEASE=true builds the release
// APK unsigned (app-release-unsigned.apk) and needs none of the properties. The
// release workflow builds that way, then signs in a separate job that alone holds
// the key (SEC-039). The release guard allows this mode only under CI and with no
// NOKARU_UPLOAD_* property set (withReleaseGuard.js).
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// nokaru: release signing';
const UNSIGNED_PROP = 'NOKARU_UNSIGNED_RELEASE';
/** Groovy: is this the "CI signs afterwards" build? */
const signLater = `(project.findProperty('${UNSIGNED_PROP}') == 'true')`;
const PROPS = [
  'NOKARU_UPLOAD_STORE_FILE',
  'NOKARU_UPLOAD_STORE_PASSWORD',
  'NOKARU_UPLOAD_KEY_ALIAS',
  'NOKARU_UPLOAD_KEY_PASSWORD',
];

const releaseSigningConfig = `
        release { ${MARKER}
            if (project.hasProperty('NOKARU_UPLOAD_STORE_FILE')) {
                storeFile file(project.property('NOKARU_UPLOAD_STORE_FILE'))
                storePassword project.findProperty('NOKARU_UPLOAD_STORE_PASSWORD')
                keyAlias project.findProperty('NOKARU_UPLOAD_KEY_ALIAS')
                keyPassword project.findProperty('NOKARU_UPLOAD_KEY_PASSWORD')
            }
        }`;

const failFast = `
${MARKER}: fail release builds when the signing properties are missing.
gradle.taskGraph.whenReady { graph ->
    // The app's own tasks only: a qa build (withQaBuildType.js) builds the libraries' release
    // variants, and is debug-signed
    def releaseTask = graph.allTasks.find { t ->
        def n = t.name
        if (t.project != project) return false
        (n.startsWith('assemble') || n.startsWith('bundle') || n.startsWith('package')) && n.endsWith('Release')
    }
    if (releaseTask != null && !${signLater}) {
        def missing = ${JSON.stringify(PROPS)}.findAll { !project.hasProperty(it) || !project.property(it) }
        if (!missing.isEmpty()) {
            throw new GradleException("Release signing is not configured: set " + missing.join(', ') +
                " in ~/.gradle/gradle.properties (see app/plugins/withReleaseSigning.js). Release builds never use the debug key.")
        }
        def f = file(project.property('NOKARU_UPLOAD_STORE_FILE'))
        if (!f.exists()) {
            throw new GradleException("Release signing: NOKARU_UPLOAD_STORE_FILE points to a file that does not exist.")
        }
    }
}
`;

function applyReleaseSigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;

  // 1. Add a release signing config next to the debug one.
  const signingRe = /(signingConfigs\s*\{\s*\n\s*debug\s*\{[\s\S]*?\n\s*\})/;
  if (!signingRe.test(gradle)) {
    throw new Error('withReleaseSigning: signingConfigs.debug block not found in app/build.gradle');
  }
  let out = gradle.replace(signingRe, `$1${releaseSigningConfig}`);

  // 2. Point the release build type at it (the template uses the debug key).
  const releaseTypeRe = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
  if (!releaseTypeRe.test(out)) {
    throw new Error('withReleaseSigning: release buildType signingConfig not found in app/build.gradle');
  }
  // Unsigned only in the "CI signs afterwards" mode; never the debug key
  out = out.replace(releaseTypeRe, `$1signingConfig (${signLater} ? null : signingConfigs.release)`);

  // 3. Fail fast when the properties are missing.
  return out + failFast;
}

const withReleaseSigning = (config) =>
  withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyReleaseSigning(cfg.modResults.contents);
    return cfg;
  });

module.exports = withReleaseSigning;
module.exports.applyReleaseSigning = applyReleaseSigning;
module.exports.UNSIGNED_PROP = UNSIGNED_PROP;
