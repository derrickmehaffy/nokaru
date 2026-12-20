// Config plugin: a minified, debug-signed `qa` build type for the local smoke flows
// (app/scripts/build-qa.sh, app/scripts/smoke.sh --apk, docs/release-checklist.md §6a).
//
// A qa APK is the release build in every way a smoke run can tell (R8, Hermes, the bundle
// inside the APK, no dev client, the release manifest) but it talks to a LOCAL server, so the
// signed-in flows can write to a test account. It is never a release and never published:
//
//  - It exists only in a qa prebuild (NOKARU_QA=1). A release prebuild has no qa build type, and
//    the release guard refuses a release build from a qa prebuild (NOKARU_QA is a dev flag there)
//    and any qa task in a release graph (withReleaseGuard.js).
//  - applicationIdSuffix ".qa" (app.nokaru.qa): it installs beside the real app, never over it.
//  - Debug-signed. It refuses the release signingConfig, and refuses to build at all when any
//    NOKARU_UPLOAD_* property or environment variable is present: the upload key is never at hand.
//  - Never production: EXPO_PUBLIC_SERVER_URL must be a dev host (localhost, 127.0.0.1, 10.0.2.2)
//    at prebuild and at build time. Cleartext is allowed for exactly those hosts
//    (withNetworkSecurity.js), never api.nokaru.app.
//  - Release hardening, checked on the built APK itself: not debuggable, allowBackup false, none
//    of the blocked permissions, no expo-dev-client (no dev launcher, no exp+ scheme), no
//    api.nokaru.app intent filters, the JS bundle inside, debug-signed. A failing APK is deleted.
//  - Local only: refused under CI (the release workflows build only assembleRelease, and there is
//    no qa job). app-qa.apk is never uploaded or attached to a Release.
//
// Gradle checks run when the app's task graph has a qa task, before anything is built. The
// configuration cache is refused, as for release (whenReady doesn't run on a cache hit).
const fs = require('fs');
const path = require('path');
const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');
const { configCacheClosure, groovyString } = require('./withReleaseGuard');
const { buildShortcutsXml } = require('./withAppShortcuts');

const MARKER = '// nokaru: qa build type';
const END_MARKER = '// nokaru: qa build type end';
const QA_SUFFIX = '.qa';
/** The only hosts a qa build may talk to (the same as withNetworkSecurity's DEV_HTTP_HOSTS). */
const QA_HOSTS = ['localhost', '127.0.0.1', '10.0.2.2'];
/** A qa server URL: http(s) to a dev host, an optional port, nothing else. */
const QA_SERVER_URL_RE = /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:[0-9]{1,5})?\/?$/;
/** Flags a qa prebuild must not have: they bring the dev client and its scheme, or dev writes. */
const QA_PREBUILD_REFUSED = ['NOKARU_DEV_CLIENT', 'NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_HC_DEV_WRITE'];
/** Flags a qa Gradle build must not have (the http opt-ins are fine there: the JS needs one). */
const QA_BUILD_REFUSED = ['NOKARU_DEV_CLIENT', 'NOKARU_HC_DEV_WRITE'];
/** An app task of the qa variant: assembleQa, createBundleQaJsAndAssets, mergeQaResources… */
const QA_TASK_RE = '.*[a-z]Qa([A-Z].*)?';

/** True for a qa prebuild. */
const isQaPrebuild = (env = process.env) => env.NOKARU_QA === '1';

/** True when `url` is a dev-host server a qa build may use. */
const isQaServerUrl = (url) => typeof url === 'string' && QA_SERVER_URL_RE.test(url);

/** Why this environment can't prebuild qa, as messages (none: it can). */
function qaPrebuildProblems(env = process.env) {
  const problems = [];
  const url = env.EXPO_PUBLIC_SERVER_URL;
  if (!isQaServerUrl(url)) {
    problems.push(
      `EXPO_PUBLIC_SERVER_URL is ${url === undefined ? 'not set' : `'${url}'`}: a qa build talks only to a ` +
        `local server (${QA_HOSTS.join(', ')}), never api.nokaru.app.`,
    );
  }
  for (const flag of QA_PREBUILD_REFUSED) {
    if (env[flag] !== undefined) problems.push(`${flag} is set: a qa prebuild has no dev client and no dev flags.`);
  }
  const keyEnv = Object.keys(env).filter((k) => k.includes('NOKARU_UPLOAD_'));
  if (keyEnv.length) problems.push(`${keyEnv.sort().join(', ')} is set: a qa build never has the upload key at hand.`);
  return problems;
}

/** The qa build type, after release in buildTypes. */
const qaBuildType = (indent) =>
  [
    `${indent}qa { ${MARKER}`,
    `${indent}    // The release build (R8, resources, ProGuard rules), but debug-signed, not debuggable and`,
    `${indent}    // installed beside the real app. Libraries have no qa variant: they build release.`,
    `${indent}    initWith release`,
    `${indent}    applicationIdSuffix "${QA_SUFFIX}"`,
    `${indent}    signingConfig signingConfigs.debug`,
    `${indent}    debuggable false`,
    `${indent}    matchingFallbacks = ['release']`,
    `${indent}}`,
  ].join('\n');

/** Inserts the qa build type after the release one. */
function insertQaBuildType(gradle) {
  const types = gradle.search(/\n\s*buildTypes\s*\{/);
  if (types === -1) throw new Error('withQaBuildType: buildTypes block not found in app/build.gradle');
  const rest = gradle.slice(types);
  const m = /\n([ \t]+)release\s*\{/.exec(rest);
  if (!m) throw new Error('withQaBuildType: release buildType not found in app/build.gradle');
  const indent = m[1];
  const close = rest.indexOf(`\n${indent}}`, m.index + m[0].length);
  if (close === -1) throw new Error('withQaBuildType: end of the release buildType not found');
  const at = types + close + indent.length + 2;
  return `${gradle.slice(0, at)}\n${qaBuildType(indent)}${gradle.slice(at)}`;
}

// Groovy. No `${…}` in the Groovy itself (this is a JS template literal).
const guard = (blockedPermissions) => `
${MARKER}: checks (app/plugins/withQaBuildType.js).
def nokaruQaBlockedPermissions = [${blockedPermissions.map(groovyString).join(', ')}]
def nokaruQaHosts = [${QA_HOSTS.map(groovyString).join(', ')}]
def nokaruQaServerUrl = java.util.regex.Pattern.compile(${groovyString(QA_SERVER_URL_RE.source)})
${configCacheClosure('nokaruQaConfigCacheOn')}
gradle.taskGraph.whenReady { graph ->
    def appTasks = graph.allTasks.findAll { t -> t.project == project }
    def qaTask = appTasks.find { t -> t.name ==~ /${QA_TASK_RE}/ }
    if (qaTask == null) return
    def problems = []
    // 1. Never with a release build, never in CI (no release workflow builds qa)
    def releaseTask = appTasks.find { t -> t.name.contains('Release') }
    if (releaseTask != null) {
        problems << ("A qa build can't share a graph with a release task (" + releaseTask.path + "). Build qa on its own.")
    }
    if (System.getenv('CI') != null || System.getenv('GITHUB_ACTIONS') != null) {
        problems << "qa builds are local only: CI builds only the release APK."
    }
    if (nokaruQaConfigCacheOn()) {
        problems << "The configuration cache must stay off for qa builds: these checks only run when the task graph is built."
    }
    // 2. Its own application id, never the real app's
    def qaType = android.buildTypes.getByName('qa')
    def qaId = android.defaultConfig.applicationId + (qaType.applicationIdSuffix ?: '')
    if (!qaId.endsWith('${QA_SUFFIX}')) {
        problems << ("The qa application id is " + qaId + ": it must end in ${QA_SUFFIX}.")
    }
    // 3. Debug-signed, with the upload key nowhere in reach
    def releaseSigning = android.signingConfigs.findByName('release')
    if (qaType.signingConfig == null || qaType.signingConfig.name != 'debug' || (releaseSigning != null && qaType.signingConfig.is(releaseSigning))) {
        problems << "The qa build type must use the debug signingConfig, never the release one."
    }
    def keyProps = project.properties.keySet().findAll { k -> k.toString().startsWith('NOKARU_UPLOAD_') }
    def keyEnv = System.getenv().keySet().findAll { k -> k.contains('NOKARU_UPLOAD_') }
    if (!keyProps.isEmpty() || !keyEnv.isEmpty()) {
        problems << ("A qa build never has the upload key at hand, but " + (keyProps + keyEnv).sort().join(', ') +
            " is set. Build with app/scripts/build-qa.sh (its own Gradle user home).")
    }
    // 4. A local server only
    def url = System.getenv('EXPO_PUBLIC_SERVER_URL')
    if (url == null || !nokaruQaServerUrl.matcher(url).matches()) {
        problems << ("EXPO_PUBLIC_SERVER_URL is " + (url == null ? "not set" : "'" + url + "'") +
            ": a qa build talks only to a local server (" + nokaruQaHosts.join(', ') + "), never api.nokaru.app.")
    }
    ${JSON.stringify(QA_BUILD_REFUSED).replace(/"/g, "'")}.each { flag ->
        if (System.getenv(flag) != null) {
            problems << (flag + " is set: a qa build has no dev client and no dev writes.")
        }
    }
    def appDir = rootProject.projectDir.parentFile
    def envFiles = (appDir.listFiles() ?: []).findAll { f -> f.isFile() && f.name.startsWith('.env') }.collect { f -> 'app/' + f.name }
    if (!envFiles.isEmpty()) {
        problems << (envFiles.sort().join(', ') + " exists: Expo's bundler reads it. Build qa without it.")
    }
    // 5. The release hardening in the build type (the APK itself is checked after packaging)
    if (qaType.debuggable) problems << "The qa build type must not be debuggable."
    if (!qaType.minifyEnabled) problems << "The qa build type must be minified (android.enableMinifyInReleaseBuilds=true)."
    if (!problems.isEmpty()) {
        throw new GradleException("qa build refused:\\n - " + problems.join("\\n - "))
    }
}
// 5. The packaged APK: not debuggable, no backup, no blocked permission, no dev client, no
//    production host, the bundle inside, debug-signed, its own id. A failing APK is deleted.
def nokaruQaApkProblems = { File apk ->
    def tools = new File(android.sdkDirectory, 'build-tools/' + android.buildToolsVersion)
    def run = { List cmd ->
        def p = cmd.collect { it.toString() }.execute()
        def out = new StringBuilder()
        def err = new StringBuilder()
        p.waitForProcessOutput(out, err)
        if (p.exitValue() != 0) throw new GradleException("qa APK check: " + cmd[0] + " failed: " + err)
        return out.toString()
    }
    def aapt2 = new File(tools, 'aapt2')
    def problems = []
    def badging = run([aapt2, 'dump', 'badging', apk])
    def pkg = badging =~ /package: name='([^']+)'/
    def id = pkg.find() ? pkg.group(1) : ''
    if (!id.endsWith('${QA_SUFFIX}') || id != android.defaultConfig.applicationId + '${QA_SUFFIX}') {
        problems << ("Its package is '" + id + "', not " + android.defaultConfig.applicationId + "${QA_SUFFIX}.")
    }
    if (badging.readLines().any { l -> l.startsWith('application-debuggable') }) problems << "It is debuggable."
    def perms = badging.readLines().findAll { l -> l.startsWith('uses-permission: ') }.collect { l -> (l =~ /name='([^']+)'/).with { it.find() ? it.group(1) : '' } }
    def blocked = perms.findAll { p -> nokaruQaBlockedPermissions.contains(p) }
    if (!blocked.isEmpty()) problems << ("It has blocked permissions: " + blocked.join(', ') + ".")
    // Health Connect: three writes ship, each by its full name: WRITE_EXERCISE (gym sessions, gym.md #168),
    // WRITE_WEIGHT and WRITE_HYDRATION (weigh-ins and water, #957); every other write is dev-only
    // (Security on P3: WRITE_STEPS/WRITE_SLEEP/... are debug-only)
    def healthWrites = perms.findAll { p -> p.startsWith('android.permission.health.WRITE_') && p != 'android.permission.health.WRITE_EXERCISE' && p != 'android.permission.health.WRITE_WEIGHT' && p != 'android.permission.health.WRITE_HYDRATION' }
    if (!healthWrites.isEmpty()) problems << ("It has Health Connect write permissions: " + healthWrites.join(', ') + ".")
    def manifest = run([aapt2, 'dump', 'xmltree', '--file', 'AndroidManifest.xml', apk])
    if (!(manifest =~ /:allowBackup\\(0x[0-9a-f]+\\)=false/).find()) problems << "allowBackup is not false."
    if ((manifest =~ /:debuggable\\(0x[0-9a-f]+\\)=true/).find()) problems << "android:debuggable is true."
    if (!(manifest =~ /:usesCleartextTraffic\\(0x[0-9a-f]+\\)=false/).find()) problems << "usesCleartextTraffic is not false."
    if (manifest.toLowerCase().contains('devlauncher') || manifest.toLowerCase().contains('devmenu')) problems << "It contains expo-dev-client (the dev launcher or dev menu)."
    if (manifest.contains('exp+')) problems << "It registers the dev client's exp+ scheme."
    if (manifest.contains('api.nokaru.app')) problems << "It has api.nokaru.app intent filters."
    // Cleartext for the dev hosts only: the network security config's domains, base config off
    def resources = run([aapt2, 'dump', 'resources', apk]).readLines()
    def at = resources.findIndexOf { l -> l.trim().matches('resource 0x[0-9a-f]+ xml/network_security_config') }
    def nscFile = at == -1 ? null : resources.drop(at + 1).take(3).collect { l -> (l =~ /\\(file\\) (\\S+)/).with { it.find() ? it.group(1) : null } }.find { it != null }
    if (nscFile == null) {
        problems << "It has no network security config."
    } else {
        def nsc = run([aapt2, 'dump', 'xmltree', '--file', nscFile, apk])
        def domains = (nsc =~ /T: '([^']*)'/).collect { it[1] }.findAll { !it.trim().isEmpty() }
        if (domains.sort() != nokaruQaHosts.collect().sort()) problems << ("Cleartext is allowed for " + domains.join(', ') + ", not exactly " + nokaruQaHosts.join(', ') + ".")
        // The base-config element's own lines, up to the next element
        def baseAt = nsc.indexOf('E: base-config')
        def baseText = baseAt == -1 ? '' : nsc.substring(baseAt + 2).with { rest -> def e = rest.indexOf('E: '); e == -1 ? rest : rest.substring(0, e) }
        if (!(baseText =~ /cleartextTrafficPermitted[^\\n]*=false/).find()) problems << "The network security config's base-config allows cleartext."
    }
    def zip = new java.util.zip.ZipFile(apk)
    try {
        if (zip.getEntry('assets/index.android.bundle') == null) problems << "It has no JS bundle inside (it would need Metro)."
    } finally {
        zip.close()
    }
    def certs = run([new File(tools, 'apksigner'), 'verify', '--print-certs', apk])
    if (!certs.contains('CN=Android Debug')) problems << "It isn't signed with the debug key."
    return problems
}
tasks.matching { t -> t.name == 'packageQa' }.configureEach { t ->
    t.doLast {
        def dir = project.layout.buildDirectory.dir('outputs/apk/qa').get().asFile
        (dir.listFiles() ?: []).findAll { f -> f.name.endsWith('.apk') }.each { apk ->
            def problems = nokaruQaApkProblems(apk)
            if (!problems.isEmpty()) {
                apk.delete()
                throw new GradleException("qa APK refused (deleted " + apk.name + "):\\n - " + problems.join("\\n - "))
            }
        }
    }
}
${END_MARKER}
`;

/** The qa build type and its checks, or the file unchanged when they're already there. */
function applyQaBuildType(gradle, blockedPermissions = []) {
  if (gradle.includes(MARKER)) return gradle;
  return insertQaBuildType(gradle) + guard(blockedPermissions);
}

/** res/values for the qa variant: its own launcher name, so it's never taken for the real app. */
const QA_STRINGS = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by plugins/withQaBuildType.js. -->
<resources>
    <string name="app_name" translatable="false">Nokaru QA</string>
</resources>
`;

const withQaBuildType = (config) => {
  if (!isQaPrebuild()) return config;
  const problems = qaPrebuildProblems();
  if (problems.length) throw new Error(`withQaBuildType: qa prebuild refused:\n - ${problems.join('\n - ')}`);
  const pkg = config.android && config.android.package;
  if (!pkg) throw new Error('withQaBuildType: android.package is required');
  const blocked = (config.android && config.android.blockedPermissions) || [];
  config = withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyQaBuildType(cfg.modResults.contents, blocked);
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      // The qa variant's own resources: launcher shortcuts that open the qa app (not app.nokaru;
      // its classes keep the app.nokaru namespace), and its launcher name.
      const res = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'qa', 'res');
      fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
      fs.mkdirSync(path.join(res, 'values'), { recursive: true });
      fs.writeFileSync(path.join(res, 'xml', 'shortcuts.xml'), buildShortcutsXml(`${pkg}${QA_SUFFIX}`, undefined, pkg));
      fs.writeFileSync(path.join(res, 'values', 'strings.xml'), QA_STRINGS);
      return cfg;
    },
  ]);
};

module.exports = withQaBuildType;
module.exports.applyQaBuildType = applyQaBuildType;
module.exports.insertQaBuildType = insertQaBuildType;
module.exports.qaPrebuildProblems = qaPrebuildProblems;
module.exports.isQaPrebuild = isQaPrebuild;
module.exports.isQaServerUrl = isQaServerUrl;
module.exports.QA_HOSTS = QA_HOSTS;
module.exports.QA_SUFFIX = QA_SUFFIX;
module.exports.QA_STRINGS = QA_STRINGS;
module.exports.QA_PREBUILD_REFUSED = QA_PREBUILD_REFUSED;
module.exports.QA_BUILD_REFUSED = QA_BUILD_REFUSED;
