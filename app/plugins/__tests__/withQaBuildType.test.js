// The qa build type (withQaBuildType.js) and the six conditions security set for it (#188):
// one describe per condition. The Gradle is checked as text, like the release guard's tests; the
// same checks were run against real builds (see the PR).
const fs = require('fs');
const path = require('path');
const withQaBuildType = require('../withQaBuildType');
const { applyReleaseGuard, DEV_FLAGS } = require('../withReleaseGuard');
const { applyReleaseSigning } = require('../withReleaseSigning');
const { allowDevHttp, buildNetworkSecurityConfig, DEV_HTTP_HOSTS } = require('../withNetworkSecurity');
const { buildShortcutsXml } = require('../withAppShortcuts');

const {
  applyQaBuildType,
  isQaPrebuild,
  isQaServerUrl,
  qaPrebuildProblems,
  QA_BUILD_REFUSED,
  QA_HOSTS,
  QA_PREBUILD_REFUSED,
  QA_STRINGS,
  QA_SUFFIX,
} = withQaBuildType;

const repo = path.join(__dirname, '../../..');
const template = fs.readFileSync(path.join(__dirname, 'fixtures/app.build.gradle'), 'utf8');
const BLOCKED = ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.USE_EXACT_ALARM'];
const QA_ENV = { NOKARU_QA: '1', EXPO_PUBLIC_SERVER_URL: 'http://10.0.2.2:1337' };

/** The whole generated app/build.gradle, as prebuild writes it (signing, guard, then qa). */
const gradle = applyQaBuildType(
  applyReleaseGuard(applyReleaseSigning(template), { ...QA_ENV }),
  BLOCKED,
);
const qaBlock = gradle.slice(gradle.indexOf('qa { // nokaru: qa build type'), gradle.indexOf('packagingOptions'));
const qaGuard = gradle.slice(gradle.indexOf('// nokaru: qa build type: checks'));
const qaGraph = qaGuard.slice(qaGuard.indexOf('gradle.taskGraph.whenReady'), qaGuard.indexOf('def nokaruQaApkProblems'));
const apkChecks = qaGuard.slice(qaGuard.indexOf('def nokaruQaApkProblems'));
const releaseGuard = gradle.slice(gradle.indexOf('// nokaru: release guard:'), gradle.indexOf('// nokaru: release guard end'));

const workflows = fs
  .readdirSync(path.join(repo, '.github/workflows'))
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => ({ name: f, text: fs.readFileSync(path.join(repo, '.github/workflows', f), 'utf8') }));
const releaseApk = workflows.find((w) => w.name === 'release-apk.yml').text;

describe('the qa build type', () => {
  it('exists only in a qa prebuild (NOKARU_QA=1): a release prebuild has none', () => {
    expect(isQaPrebuild({})).toBe(false);
    expect(isQaPrebuild({ NOKARU_QA: 'true' })).toBe(false);
    expect(isQaPrebuild({ NOKARU_QA: '1' })).toBe(true);
    const saved = process.env.NOKARU_QA;
    delete process.env.NOKARU_QA;
    try {
      const config = { name: 'x', slug: 'x', android: { package: 'app.nokaru' } };
      expect(withQaBuildType(config)).toBe(config);
      expect(config.mods).toBeUndefined();
    } finally {
      if (saved !== undefined) process.env.NOKARU_QA = saved;
    }
  });

  it('goes after release, inherits it (R8, resources, ProGuard rules) and falls back to the libraries’ release', () => {
    expect(gradle.indexOf('qa { // nokaru: qa build type')).toBeGreaterThan(gradle.indexOf('crunchPngs enablePngCrunchInRelease'));
    expect(qaBlock).toContain('initWith release');
    expect(qaBlock).toContain("matchingFallbacks = ['release']");
    // Still inside buildTypes
    const types = gradle.slice(gradle.indexOf('buildTypes {'), gradle.indexOf('packagingOptions'));
    expect(types).toContain('qa { // nokaru: qa build type');
  });

  it('is added once, and composes with withReleaseSigning in either order', () => {
    expect(applyQaBuildType(gradle, BLOCKED)).toBe(gradle);
    const other = applyReleaseSigning(applyQaBuildType(template, BLOCKED));
    expect(other).toContain('signingConfig (');
    // withReleaseSigning still rewrote release's signing, not qa's
    const release = other.slice(other.indexOf('        release {', other.indexOf('buildTypes')), other.indexOf('qa { // nokaru'));
    expect(release).toContain('signingConfigs.release)');
    const qa = other.slice(other.indexOf('qa { // nokaru'), other.indexOf('packagingOptions'));
    expect(qa).toContain('signingConfig signingConfigs.debug');
  });

  it('has its own launcher name and shortcuts that open the qa app, not app.nokaru', () => {
    expect(QA_STRINGS).toContain('<string name="app_name" translatable="false">Nokaru QA</string>');
    const xml = buildShortcutsXml(`app.nokaru${QA_SUFFIX}`, undefined, 'app.nokaru');
    expect(xml).toContain('android:targetPackage="app.nokaru.qa"');
    expect(xml).toContain('android:targetClass="app.nokaru.MainActivity"');
    expect(xml).not.toContain('android:targetPackage="app.nokaru"');
  });

  it('checks only graphs with an app qa task, and has no JS template leftovers', () => {
    expect(qaGraph).toContain('def appTasks = graph.allTasks.findAll { t -> t.project == project }');
    expect(qaGraph).toContain("def qaTask = appTasks.find { t -> t.name ==~ /.*[a-z]Qa([A-Z].*)?/ }");
    expect(qaGraph).toContain('if (qaTask == null) return');
    const re = /^.*[a-z]Qa([A-Z].*)?$/;
    for (const n of ['assembleQa', 'packageQa', 'createBundleQaJsAndAssets', 'mergeQaResources', 'installQa']) expect(re.test(n)).toBe(true);
    for (const n of ['assembleRelease', 'assembleDebug', 'Qa', 'assembleQuality', 'lintVitalAnalyzeRelease']) expect(re.test(n)).toBe(false);
    expect(qaGuard).not.toMatch(/\$\{/);
    expect(qaGuard).not.toContain('undefined');
    expect(qaGuard).toContain('throw new GradleException("qa build refused:\\n - " + problems.join("\\n - "))');
  });
});

describe('1. the guard stays authoritative', () => {
  it('a qa graph with any app release task is refused', () => {
    expect(qaGraph).toContain("def releaseTask = appTasks.find { t -> t.name.contains('Release') }");
    expect(qaGraph).toContain("A qa build can't share a graph with a release task");
  });

  it('a release graph with any qa task is refused by the release guard', () => {
    expect(releaseGuard).toContain("def qaTask = appTasks.find { t -> t.name ==~ /.*[a-z]Qa([A-Z].*)?/ }");
    expect(releaseGuard).toContain("A release build can't include a qa task (");
    const inRelease = releaseGuard.slice(releaseGuard.indexOf('if (releaseTask != null)'));
    expect(inRelease).toContain('if (qaTask != null)');
  });

  it('the release guard and signing check look at the app’s own tasks (a qa build builds the libraries’ release)', () => {
    expect(releaseGuard).toContain('def appTasks = graph.allTasks.findAll { t -> t.project == project }');
    expect(releaseGuard).toMatch(/def releaseTask = appTasks\.find \{ t ->/);
    expect(gradle).toContain('        if (t.project != project) return false');
  });

  it('a release from a qa prebuild is refused: NOKARU_QA is a dev flag', () => {
    expect(DEV_FLAGS).toContain('NOKARU_QA');
    const line = releaseGuard.split('\n').find((l) => l.startsWith('def nokaruPrebuildProblems = '));
    expect(line).toContain('At prebuild, NOKARU_QA was set: it is a dev-only flag.');
  });

  it('the release workflows fail on a qa flag or a qa build type, and qa refuses CI', () => {
    for (const name of ['release-apk.yml', 'release-launch-gate.yml']) {
      const text = workflows.find((w) => w.name === name).text;
      expect([name, /for flag in [^;]*\bNOKARU_QA\b[^;]*; do/.test(text)]).toEqual([name, true]);
      expect([name, text.includes("grep -q 'nokaru: qa build type' android/app/build.gradle")]).toEqual([name, true]);
    }
    expect(qaGraph).toContain("if (System.getenv('CI') != null || System.getenv('GITHUB_ACTIONS') != null)");
    const script = fs.readFileSync(path.join(__dirname, '../../scripts/build-qa.sh'), 'utf8');
    expect(script).toContain('qa builds are local only, never in CI');
  });

  it('refuses the configuration cache, like a release (whenReady does not run on a cache hit)', () => {
    expect(qaGuard).toContain('def nokaruQaConfigCacheOn = { ->');
    expect(qaGraph).toContain('if (nokaruQaConfigCacheOn())');
  });
});

describe('2. its own application id', () => {
  it('is app.nokaru.qa (applicationIdSuffix ".qa")', () => {
    expect(QA_SUFFIX).toBe('.qa');
    expect(qaBlock).toContain('applicationIdSuffix ".qa"');
  });

  it('refuses any qa id, in the build and in the APK, that doesn’t end in .qa', () => {
    expect(qaGraph).toContain("def qaId = android.defaultConfig.applicationId + (qaType.applicationIdSuffix ?: '')");
    expect(qaGraph).toContain("if (!qaId.endsWith('.qa'))");
    expect(apkChecks).toContain("if (!id.endsWith('.qa') || id != android.defaultConfig.applicationId + '.qa')");
  });
});

describe('3. debug signing only, never the upload key', () => {
  it('uses the debug signingConfig and refuses the release one', () => {
    expect(qaBlock).toContain('signingConfig signingConfigs.debug');
    expect(qaGraph).toContain("qaType.signingConfig.name != 'debug'");
    expect(qaGraph).toContain('qaType.signingConfig.is(releaseSigning)');
    expect(qaGraph).toContain('The qa build type must use the debug signingConfig, never the release one.');
    expect(apkChecks).toContain("if (!certs.contains('CN=Android Debug'))");
  });

  it('refuses any NOKARU_UPLOAD_* property or environment variable', () => {
    expect(qaGraph).toContain("project.properties.keySet().findAll { k -> k.toString().startsWith('NOKARU_UPLOAD_') }");
    expect(qaGraph).toContain("System.getenv().keySet().findAll { k -> k.contains('NOKARU_UPLOAD_') }");
    expect(qaGraph).toContain('A qa build never has the upload key at hand');
    expect(qaPrebuildProblems({ ...QA_ENV, NOKARU_UPLOAD_STORE_PASSWORD: 'x', ORG_GRADLE_PROJECT_NOKARU_UPLOAD_KEY_ALIAS: 'y' })).toEqual([
      'NOKARU_UPLOAD_STORE_PASSWORD, ORG_GRADLE_PROJECT_NOKARU_UPLOAD_KEY_ALIAS is set: a qa build never has the upload key at hand.',
    ]);
  });

  it('build-qa.sh builds in its own Gradle user home, away from the key’s properties', () => {
    const script = fs.readFileSync(path.join(__dirname, '../../scripts/build-qa.sh'), 'utf8');
    expect(script).toContain('GRADLE_USER_HOME="$gradle_home"');
    expect(script).toContain('QA_GRADLE_HOME can\'t be ~/.gradle');
    expect(script).toContain("grep -q 'NOKARU_UPLOAD_' \"$gradle_home/gradle.properties\"");
    // Only the downloads are shared, never gradle.properties
    expect(script).toContain('for d in caches wrapper jdks; do');
  });
});

describe('4. never production', () => {
  const GOOD = ['http://10.0.2.2:1337', 'http://localhost:1343/', 'http://127.0.0.1', 'https://10.0.2.2:8443'];
  const BAD = [
    'https://api.nokaru.app',
    'http://api.nokaru.app',
    'https://nokaru.app',
    'http://192.168.1.20:1337',
    'http://10.0.2.2.example.com',
    'http://localhost.example.com',
    'http://10.0.2.2@api.nokaru.app',
    'http://10.0.2.2:1337/api',
    'http://10.0.2.2:1337?x=https://api.nokaru.app',
    ' http://10.0.2.2:1337',
    '',
  ];
  const URL_CASES = [...GOOD, ...BAD];

  it('accepts only http(s) to localhost, 127.0.0.1 and 10.0.2.2', () => {
    for (const ok of GOOD) expect([ok, isQaServerUrl(ok)]).toEqual([ok, true]);
    for (const bad of [...BAD, undefined]) expect([bad, isQaServerUrl(bad)]).toEqual([bad, false]);
  });

  it('refuses a production or non-dev URL at prebuild and in the build (the same pattern)', () => {
    expect(qaPrebuildProblems(QA_ENV)).toEqual([]);
    expect(qaPrebuildProblems({ NOKARU_QA: '1', EXPO_PUBLIC_SERVER_URL: 'https://api.nokaru.app' })).toEqual([
      "EXPO_PUBLIC_SERVER_URL is 'https://api.nokaru.app': a qa build talks only to a local server (localhost, 127.0.0.1, 10.0.2.2), never api.nokaru.app.",
    ]);
    expect(qaPrebuildProblems({ NOKARU_QA: '1' })[0]).toContain('EXPO_PUBLIC_SERVER_URL is not set');
    // The Groovy pattern, read back from its single-quoted literal, decides every case the same
    const literal = /def nokaruQaServerUrl = java\.util\.regex\.Pattern\.compile\('((?:[^'\\]|\\.)*)'\)/.exec(qaGuard);
    expect(literal).not.toBeNull();
    const groovy = new RegExp(literal[1].replace(/\\(.)/g, '$1'));
    for (const url of URL_CASES) expect([url, groovy.test(url)]).toEqual([url, isQaServerUrl(url)]);
    expect(qaGraph).toContain("def url = System.getenv('EXPO_PUBLIC_SERVER_URL')");
    expect(qaGraph).toContain('if (url == null || !nokaruQaServerUrl.matcher(url).matches())');
  });

  it('allows cleartext for exactly those hosts (the network security config), checked in the APK', () => {
    expect(QA_HOSTS).toEqual(['localhost', '127.0.0.1', '10.0.2.2']);
    expect(DEV_HTTP_HOSTS).toEqual(QA_HOSTS);
    expect(allowDevHttp({ NOKARU_QA: '1' })).toBe(true);
    expect(allowDevHttp({ NOKARU_QA: 'true' })).toBe(false);
    const nsc = buildNetworkSecurityConfig();
    expect(nsc).toContain('<base-config cleartextTrafficPermitted="false" />');
    expect(nsc).not.toContain('nokaru.app');
    expect(apkChecks).toContain('if (domains.sort() != nokaruQaHosts.collect().sort())');
    expect(apkChecks).toContain("The network security config's base-config allows cleartext.");
    expect(apkChecks).toContain('usesCleartextTraffic is not false.');
  });

  it('refuses app/.env files and the dev-client flags (the http opt-in is allowed: the JS needs it)', () => {
    expect(QA_BUILD_REFUSED).toEqual(['NOKARU_DEV_CLIENT', 'NOKARU_HC_DEV_WRITE']);
    expect(qaGraph).toContain("['NOKARU_DEV_CLIENT','NOKARU_HC_DEV_WRITE'].each { flag ->");
    expect(qaGraph).toContain("f.isFile() && f.name.startsWith('.env')");
    expect(QA_PREBUILD_REFUSED).toEqual(['NOKARU_DEV_CLIENT', 'NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_HC_DEV_WRITE']);
    for (const flag of QA_PREBUILD_REFUSED) {
      expect(qaPrebuildProblems({ ...QA_ENV, [flag]: '1' })).toEqual([`${flag} is set: a qa prebuild has no dev client and no dev flags.`]);
    }
  });
});

describe('5. release hardening', () => {
  it('is not debuggable and is minified', () => {
    expect(qaBlock).toContain('debuggable false');
    expect(qaGraph).toContain('if (qaType.debuggable) problems << "The qa build type must not be debuggable."');
    expect(qaGraph).toContain('if (!qaType.minifyEnabled)');
  });

  it('checks the packaged APK and deletes it when a check fails', () => {
    expect(qaGuard).toContain("tasks.matching { t -> t.name == 'packageQa' }.configureEach { t ->");
    expect(qaGuard).toContain('apk.delete()');
    expect(apkChecks).toContain("l.startsWith('application-debuggable')");
    expect(apkChecks).toContain(':debuggable\\(0x[0-9a-f]+\\)=true');
    expect(apkChecks).toContain(':allowBackup\\(0x[0-9a-f]+\\)=false');
    expect(apkChecks).toContain("zip.getEntry('assets/index.android.bundle') == null");
  });

  it('refuses the blocked permissions, taken from the app config', () => {
    expect(qaGuard).toContain("def nokaruQaBlockedPermissions = ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.USE_EXACT_ALARM']");
    expect(apkChecks).toContain('def blocked = perms.findAll { p -> nokaruQaBlockedPermissions.contains(p) }');
  });

  it('refuses every Health Connect write but WRITE_EXERCISE: the others are debug-only (Security on P3; gym.md #168)', () => {
    expect(apkChecks).toContain("def healthWrites = perms.findAll { p -> p.startsWith('android.permission.health.WRITE_') && p != 'android.permission.health.WRITE_EXERCISE' }");
    // Exactly one exception, by its full name: never a prefix or a pattern
    expect(apkChecks.match(/p != 'android\.permission\.health\.WRITE_[A-Z_]+'/g)).toEqual(["p != 'android.permission.health.WRITE_EXERCISE'"]);
    expect(apkChecks).toContain('Health Connect write permissions');
  });

  it('has no expo-dev-client and no api.nokaru.app intent filters', () => {
    expect(apkChecks).toContain("manifest.toLowerCase().contains('devlauncher')");
    expect(apkChecks).toContain("manifest.contains('exp+')");
    expect(apkChecks).toContain("manifest.contains('api.nokaru.app')");
  });
});

describe('6. never published', () => {
  const gradlewLines = workflows.flatMap((w) =>
    w.text
      .split('\n')
      .filter((l) => /gradlew/.test(l))
      .map((l) => ({ name: w.name, line: l.trim() })),
  );

  // The only other Gradle run allowed: android-ci's app-native-tests job (#335), which runs the
  // native modules' JVM unit tests and nothing else. Its task list is built in one line, which can
  // only ever produce ':<module>:testDebugUnitTest' (debug variant, unit tests: never an assemble,
  // bundle, publish, install or the qa variant), and passed to exactly one gradlew line.
  const NATIVE_TESTS_GRADLEW = './gradlew --no-daemon --no-configuration-cache "${tasks[@]}"';
  const NATIVE_TESTS_TASK = 'tasks+=(":$name:testDebugUnitTest")';
  // And one fixed line in the same job (#1024): the release variant's packaged manifest, written
  // for manifest-check. It merges manifests only: no compile, no APK, nothing installable or signed.
  const MANIFEST_GRADLEW = './gradlew --no-daemon --no-configuration-cache :app:processReleaseManifestForPackage';

  it('the release builds (release-apk, and the launch gate that mirrors it) are exactly assembleRelease, android-ci runs only module unit tests, and no workflow runs Gradle otherwise', () => {
    const line = 'run: ./gradlew assembleRelease --no-daemon --no-configuration-cache -PNOKARU_UNSIGNED_RELEASE=true';
    expect(gradlewLines).toEqual([
      { name: 'android-ci.yml', line: MANIFEST_GRADLEW },
      { name: 'android-ci.yml', line: NATIVE_TESTS_GRADLEW },
      { name: 'release-apk.yml', line },
      { name: 'release-launch-gate.yml', line },
    ]);
  });

  it("android-ci's Gradle tasks can only be testDebugUnitTest, plus the one fixed manifest task: one task line, no other task names", () => {
    const ci = workflows.find((w) => w.name === 'android-ci.yml').text;
    const taskLines = ci.split('\n').map((l) => l.trim()).filter((l) => /tasks\+?=/.test(l));
    // the array is declared empty once and filled by exactly the one fixed line
    expect(taskLines).toEqual(['tasks=()', NATIVE_TESTS_TASK]);
    // the gradlew lines: the fixed manifest task, and the one that passes only that array; no
    // extra tasks, flags or init scripts on either
    expect(ci.split('\n').filter((l) => /gradlew/.test(l)).map((l) => l.trim())).toEqual([MANIFEST_GRADLEW, NATIVE_TESTS_GRADLEW]);
    // NOKARU_QA is banned outright in android-ci: as -P, as ORG_GRADLE_PROJECT_*, or as a plain env
    // var that prebuild or a config plugin could read. The JVM option variables (GRADLE_OPTS,
    // JAVA_OPTS, JAVA_TOOL_OPTIONS, _JAVA_OPTIONS) can set -Dorg.gradle.project.* (security and QA 3,
    // after #335 / on #362)
    for (const banned of [/assemble/i, /bundle(Release|Debug|Qa)/i, /publish/i, /install(Debug|Release|Qa)/i, /\bQa[A-Z]\w*UnitTest/, /testQa/i, /NOKARU_QA/, /GRADLE_OPTS|JAVA_OPTS|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS/, /--init-script|-I\s/]) {
      expect({ banned: String(banned), match: banned.test(ci) }).toEqual({ banned: String(banned), match: false });
    }
  });

  it('no workflow builds, uploads or attaches a qa APK', () => {
    for (const { name, text } of workflows) {
      for (const qa of [/assembleQa/i, /app-qa/i, /outputs\/apk\/qa/i, /build-qa/i, /NOKARU_QA=1/, /\bqa\.apk\b/i]) {
        expect({ name, match: qa.test(text) }).toEqual({ name, match: false });
      }
    }
  });

  it('the release uploads only the release APK it signed', () => {
    expect(releaseApk).toContain('apk=android/app/build/outputs/apk/release/app-release-unsigned.apk');
    // Only actions/upload-artifact steps publish anything; other steps' paths (actions/cache,
    // download-artifact) are not uploads (QA on #199, after #206)
    const steps = releaseApk.split(/^(?=\s+- (?:name|uses): )/m);
    const uploadSteps = steps.filter((s) => /^\s+-?\s*uses: actions\/upload-artifact@/m.test(s));
    expect(uploadSteps.length).toBe([...releaseApk.matchAll(/uses: actions\/upload-artifact@/g)].length);
    const uploads = uploadSteps.map((s) => /^\s+path: (.+)$/m.exec(s)?.[1]);
    expect(uploads).toEqual(['${{ runner.temp }}/unsigned/', '${{ runner.temp }}/out/']);
    const publish = workflows.find((w) => w.name === 'release-publish.yml').text;
    expect(publish).toMatch(/gh release create "\$TAG" "\$RUNNER_TEMP\/out\/\$APK" "\$RUNNER_TEMP\/out\/\$APK\.sha256"/);
  });
});

describe('build-qa.sh Gradle JVM limits', () => {
  const { spawnSync } = require('child_process');
  const scriptPath = path.join(__dirname, '../../scripts/build-qa.sh');
  // The limits are checked before anything else; CI=1 makes a good value stop at the CI refusal,
  // so nothing is built, locked or written.
  const run = (env) =>
    spawnSync('bash', [scriptPath], { env: { PATH: process.env.PATH, HOME: process.env.HOME, CI: '1', ...env }, encoding: 'utf8' })
      .stderr.split('\n')[0];
  const CI_REFUSAL = 'build-qa: qa builds are local only, never in CI';

  it('passes the checked values to Gradle, with Metaspace at 1g by default (512m ran out)', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');
    expect(script).toContain('jvm_heap="${QA_BUILD_HEAP:-2048m}"');
    expect(script).toContain('jvm_metaspace="${QA_BUILD_METASPACE:-1g}"');
    expect(script).toContain('"-Dorg.gradle.jvmargs=-Xmx$jvm_heap -XX:MaxMetaspaceSize=$jvm_metaspace -Djava.io.tmpdir=$TMPDIR"');
    expect(script).not.toMatch(/MaxMetaspaceSize=512m/);
    expect(run({})).toBe(CI_REFUSAL);
  });

  it('takes sizes in m or g', () => {
    for (const env of [{ QA_BUILD_METASPACE: '1536m' }, { QA_BUILD_HEAP: '3g', QA_BUILD_METASPACE: '2G' }]) {
      expect([env, run(env)]).toEqual([env, CI_REFUSAL]);
    }
  });

  it('refuses anything but a size, so no other JVM flag gets into jvmargs', () => {
    // Values ending in m or g with text inside reach each branch's digit check; under the infinity
    // cap no cap arithmetic runs, so only that check can refuse them.
    const values = ['1g -XX:+UseSerialGC', '0m', '08g', '2.5g', '1024', 'g', '-1g', '1g;id',
      '512m -XX:+UseSerialGC -Xss1m', '1 -X*1g', '1m\n-XX:+UseSerialGC -Xss1m', '2$(id)m'];
    for (const cap of [undefined, 'infinity']) {
      const memoryMax = cap ? { QA_BUILD_MEMORY_MAX: cap } : {};
      for (const value of values) {
        expect([cap, value, run({ ...memoryMax, QA_BUILD_METASPACE: value })]).toEqual([cap, value, `build-qa: QA_BUILD_METASPACE '${value.split('\n')[0]}`
          + (value.includes('\n') ? '' : "' isn't a size like 1024m or 1g")]);
        expect([cap, value, run({ ...memoryMax, QA_BUILD_HEAP: value })]).toEqual([cap, value, `build-qa: QA_BUILD_HEAP '${value.split('\n')[0]}`
          + (value.includes('\n') ? '' : "' isn't a size like 2048m or 2g")]);
      }
    }
  });

  it('refuses a heap and Metaspace that fill the memory cap, and skips the check for a cap it cannot read', () => {
    expect(run({ QA_BUILD_HEAP: '6g', QA_BUILD_METASPACE: '2g' })).toBe(
      'build-qa: QA_BUILD_HEAP (6g) plus QA_BUILD_METASPACE (2g) fills the 8G cap: nothing is left for Kotlin, Metro and CMake',
    );
    expect(run({ QA_BUILD_MEMORY_MAX: '3072M' })).toMatch(/fills the 3072M cap/);
    expect(run({ QA_BUILD_HEAP: '6g', QA_BUILD_METASPACE: '2g', QA_BUILD_MEMORY_MAX: '12G' })).toBe(CI_REFUSAL);
    expect(run({ QA_BUILD_HEAP: '20g', QA_BUILD_MEMORY_MAX: 'infinity' })).toBe(CI_REFUSAL);
    // Every unit systemd takes for the cap: K, M, G, T and plain bytes (3072 MiB each, then 1T)
    for (const capValue of ['3145728K', '3072M', '3G', '3221225472']) {
      expect([capValue, run({ QA_BUILD_MEMORY_MAX: capValue })]).toEqual([capValue, `build-qa: QA_BUILD_HEAP (2048m) plus QA_BUILD_METASPACE (1g) fills the ${capValue} cap: nothing is left for Kotlin, Metro and CMake`]);
    }
    expect(run({ QA_BUILD_HEAP: '1000g', QA_BUILD_MEMORY_MAX: '1T' })).toBe(CI_REFUSAL);
    expect(run({ QA_BUILD_HEAP: '1023g', QA_BUILD_MEMORY_MAX: '1T' })).toMatch(/fills the 1T cap/);
  });
});
