const fs = require('fs');
const os = require('os');
const path = require('path');

const withHealthConnect = require('react-native-health-connect/app.plugin');
const withHealthPrivacyRationale = require('../withHealthPrivacyRationale');
const { allowDevWrite, applyDebugManifest, buildActivitySource, HEALTH_PERMISSIONS, HEALTH_READS, HEALTH_WRITES, PRIVACY_POLICY_URL, WRITE_EXERCISE, WRITE_HYDRATION, WRITE_RESTING_HEART_RATE, WRITE_SLEEP, WRITE_STEPS, WRITE_WEIGHT } =
  withHealthPrivacyRationale;

const RATIONALE = 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE';
const VIEW_USAGE = 'android.intent.action.VIEW_PERMISSION_USAGE';

const manifest = () => ({
  manifest: {
    $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android', package: 'app.nokaru' },
    'uses-permission': [
      { $: { 'android:name': 'android.permission.INTERNET' } },
      { $: { 'android:name': 'android.permission.health.READ_HEART_RATE' } },
    ],
    application: [
      {
        $: { 'android:name': '.MainApplication' },
        activity: [
          {
            $: { 'android:name': '.MainActivity', 'android:exported': 'true' },
            'intent-filter': [
              {
                action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
              },
            ],
          },
        ],
      },
    ],
  },
});

const DEBUG_TEMPLATE = `<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">

    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW"/>

    <application android:usesCleartextTraffic="true" />
</manifest>
`;

const actions = (el) => (el['intent-filter'] || []).flatMap((f) => (f.action || []).map((a) => a.$['android:name']));
const perms = (m) => m.manifest['uses-permission'].map((p) => p.$['android:name']);

// Expo runs manifest mods in REVERSE plugin order (the last plugin's mod runs first). Ours must
// see the library's output, so app.config.ts lists ours BEFORE "react-native-health-connect".
// Apply the two in exactly the order app.config.ts lists them.
const LIB = 'react-native-health-connect';
const OURS = './plugins/withHealthPrivacyRationale';
const PLUGINS = { [LIB]: withHealthConnect, [OURS]: withHealthPrivacyRationale };
const appConfigOrder = () =>
  require('../../app.config')
    .default.plugins.map((p) => (Array.isArray(p) ? p[0] : p))
    .filter((name) => name in PLUGINS);

/** Both plugins, in app.config.ts order, with their mods run by hand against `root`. */
async function runMods(root, base = manifest()) {
  let config = { name: 'n', slug: 'n', android: { package: 'app.nokaru' } };
  for (const name of appConfigOrder()) config = PLUGINS[name](config);
  const { mods } = config;
  const modRequest = { projectRoot: root, platformProjectRoot: path.join(root, 'android'), platform: 'android' };
  const m = await mods.android.manifest({ ...config, modResults: base, modRequest });
  await mods.android.dangerous({ ...config, modResults: {}, modRequest });
  return m.modResults;
}

describe('withHealthPrivacyRationale', () => {
  const saved = process.env.NOKARU_HC_DEV_WRITE;
  let root;
  beforeEach(() => {
    delete process.env.NOKARU_HC_DEV_WRITE;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-'));
    fs.mkdirSync(path.join(root, 'android/app/src/debug'), { recursive: true });
    fs.writeFileSync(path.join(root, 'android/app/src/debug/AndroidManifest.xml'), DEBUG_TEMPLATE);
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.NOKARU_HC_DEV_WRITE;
    else process.env.NOKARU_HC_DEV_WRITE = saved;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('app.config.ts lists both plugins, ours first', () => {
    expect(appConfigOrder()).toEqual([OURS, LIB]);
  });

  it('the plugin adds the rationale activity and the VIEW_PERMISSION_USAGE alias, and points neither at MainActivity', async () => {
    const out = await runMods(root);
    const app = out.manifest.application[0];

    const main = app.activity.find((a) => a.$['android:name'] === '.MainActivity');
    expect(actions(main)).toEqual(['android.intent.action.MAIN']);

    const handlers = app.activity.filter((a) => actions(a).includes(RATIONALE));
    expect(handlers.map((a) => a.$['android:name'])).toEqual(['.HealthPrivacyActivity']);
    expect(handlers[0].$['android:exported']).toBe('true');

    const aliases = app['activity-alias'];
    expect(aliases).toHaveLength(1); // the library's ViewPermissionUsageActivity is gone
    const [alias] = aliases;
    expect(alias.$).toEqual({
      'android:name': '.HealthPermissionUsageActivity',
      'android:exported': 'true',
      'android:targetActivity': '.HealthPrivacyActivity',
      'android:permission': 'android.permission.START_VIEW_PERMISSION_USAGE',
    });
    expect(alias['intent-filter']).toEqual([
      {
        action: [{ $: { 'android:name': VIEW_USAGE } }],
        category: [{ $: { 'android:name': 'android.intent.category.HEALTH_PERMISSIONS' } }],
      },
    ]);
  });

  it('is idempotent: a second run leaves one activity and one alias', async () => {
    const once = await runMods(root);
    const twice = await runMods(root, once);
    const app = twice.manifest.application[0];
    expect(app.activity.filter((a) => a.$['android:name'] === '.HealthPrivacyActivity')).toHaveLength(1);
    expect(app['activity-alias']).toHaveLength(1);
    for (const p of HEALTH_PERMISSIONS) expect(perms(twice).filter((x) => x === p)).toHaveLength(1);
  });

  it('writes the rationale activity, which opens the privacy policy URL', async () => {
    await runMods(root);
    const kt = fs.readFileSync(
      path.join(root, 'android/app/src/main/java/app/nokaru/HealthPrivacyActivity.kt'),
      'utf8',
    );
    expect(kt).toBe(buildActivitySource('app.nokaru'));
    expect(kt).toMatch(/^package app\.nokaru$/m);
    expect(kt).toContain(`const val PRIVACY_POLICY_URL = "${PRIVACY_POLICY_URL}"`);
    expect(kt).toMatch(/Intent\.ACTION_VIEW/);
    expect(kt).toMatch(/finish\(\)/);
    expect(PRIVACY_POLICY_URL).toBe('https://nokaru.app/privacy/#health-connect');
  });

  it('declares exactly three Health Connect writes in the main manifest: exercise (gym.md, #168), weight and hydration (#957)', () => {
    expect(WRITE_EXERCISE).toBe('android.permission.health.WRITE_EXERCISE');
    expect(WRITE_WEIGHT).toBe('android.permission.health.WRITE_WEIGHT');
    expect(WRITE_HYDRATION).toBe('android.permission.health.WRITE_HYDRATION');
    expect(HEALTH_WRITES).toEqual([WRITE_EXERCISE, WRITE_WEIGHT, WRITE_HYDRATION]);
    expect(HEALTH_PERMISSIONS).toEqual([...HEALTH_READS, WRITE_EXERCISE, WRITE_WEIGHT, WRITE_HYDRATION]);
    // The dev-only sample writers never include exercise, and the reads never include a write
    expect([WRITE_STEPS, WRITE_WEIGHT, WRITE_SLEEP, WRITE_RESTING_HEART_RATE]).not.toContain(WRITE_EXERCISE);
    expect(HEALTH_READS.some((p) => p.includes('.WRITE_'))).toBe(false);
  });

  it('declares exactly these Health Connect reads (the privacy page and docs/contracts/activity.md §4 name them)', () => {
    expect(HEALTH_READS).toEqual([
      'android.permission.health.READ_STEPS',
      'android.permission.health.READ_EXERCISE',
      'android.permission.health.READ_HEART_RATE',
      'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
      'android.permission.health.READ_TOTAL_CALORIES_BURNED',
      'android.permission.health.READ_DISTANCE',
      'android.permission.health.READ_HEALTH_DATA_HISTORY',
      // Scale weigh-ins (P3). Release gate: no APK with this before the privacy page names it
      'android.permission.health.READ_WEIGHT',
      // Sleep nights (P7). Release gate: no APK with this before the privacy page names it
      'android.permission.health.READ_SLEEP',
      // P11: the recovery hint, read only
      'android.permission.health.READ_RESTING_HEART_RATE',
      'android.permission.health.READ_HEART_RATE_VARIABILITY',
    ]);
    expect(HEALTH_READS.every((p) => p.startsWith('android.permission.health.READ_'))).toBe(true);
  });

  it('weight is read only: never WRITE_WEIGHT, never body fat (Security on P3)', () => {
    expect(HEALTH_READS).not.toContain('android.permission.health.WRITE_WEIGHT');
    expect(HEALTH_READS).not.toContain('android.permission.health.READ_BODY_FAT');
    expect(HEALTH_READS.filter((p) => /WEIGHT|BODY_FAT/.test(p))).toEqual(['android.permission.health.READ_WEIGHT']);
  });

  it('sleep is read only: never WRITE_SLEEP in the reads (P7)', () => {
    expect(HEALTH_READS.filter((p) => /SLEEP/.test(p))).toEqual(['android.permission.health.READ_SLEEP']);
    // Security on P7: never a sleep write, never background reads; history was already declared for imports
    expect(HEALTH_READS).not.toContain(WRITE_SLEEP);
    expect(HEALTH_READS).not.toContain('android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND');
    expect(HEALTH_READS.filter((p) => p === 'android.permission.health.READ_HEALTH_DATA_HISTORY')).toHaveLength(1);
  });

  it('the recovery hint is read only: resting heart rate and HRV, never a write or the all-day series (P11)', () => {
    expect(HEALTH_READS.filter((p) => /RESTING|VARIABILITY/.test(p))).toEqual([
      'android.permission.health.READ_RESTING_HEART_RATE',
      'android.permission.health.READ_HEART_RATE_VARIABILITY',
    ]);
    expect(HEALTH_READS).not.toContain(WRITE_RESTING_HEART_RATE);
    expect(HEALTH_READS).not.toContain('android.permission.health.WRITE_HEART_RATE_VARIABILITY');
    expect(HEALTH_READS).not.toContain('android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND');
  });

  describe('the plugin adds the reads and adds WRITE_STEPS and WRITE_WEIGHT only when NOKARU_HC_DEV_WRITE is set', () => {
    const debugManifest = () => fs.readFileSync(path.join(root, 'android/app/src/debug/AndroidManifest.xml'), 'utf8');

    it('opt-in is exactly NOKARU_HC_DEV_WRITE=1', () => {
      expect(allowDevWrite({})).toBe(false);
      expect(allowDevWrite({ NOKARU_HC_DEV_WRITE: 'true' })).toBe(false);
      expect(allowDevWrite({ NOKARU_HC_DEV_WRITE: '1' })).toBe(true);
    });

    it('without the flag: the reads are the only health permissions, anywhere', async () => {
      const out = await runMods(root);
      expect(perms(out).filter((p) => p.startsWith('android.permission.health.'))).toEqual(HEALTH_PERMISSIONS);
      expect(perms(out)).toContain('android.permission.INTERNET');
      expect(debugManifest()).toBe(DEBUG_TEMPLATE);
      expect(debugManifest()).not.toContain(WRITE_STEPS);
      expect(debugManifest()).not.toContain(WRITE_WEIGHT);
      expect(debugManifest()).not.toContain(WRITE_SLEEP);
      expect(debugManifest()).not.toContain(WRITE_RESTING_HEART_RATE);
      // The main manifest's health writes: exercise (gym.md, #168), weight and hydration (#957); no other
      expect(perms(out).filter((p) => p.startsWith('android.permission.health.WRITE_'))).toEqual([WRITE_EXERCISE, WRITE_WEIGHT, WRITE_HYDRATION]);
    });

    it('with NOKARU_HC_DEV_WRITE=1: WRITE_STEPS goes into the debug manifest only', async () => {
      process.env.NOKARU_HC_DEV_WRITE = '1';
      const out = await runMods(root);
      expect(perms(out).filter((p) => p.startsWith('android.permission.health.'))).toEqual(HEALTH_PERMISSIONS);
      expect(debugManifest().match(new RegExp(WRITE_STEPS.replace(/\./g, '\\.'), 'g'))).toHaveLength(1);
      // The sample weigh-ins writer (P3): the same opt-in, the debug manifest only, exactly once
      expect(debugManifest().match(new RegExp(WRITE_WEIGHT.replace(/\./g, '\\.'), 'g'))).toHaveLength(1);
      // The sample nights writer (P7): the same opt-in, the debug manifest only, exactly once
      expect(debugManifest().match(new RegExp(WRITE_SLEEP.replace(/\./g, '\\.'), 'g'))).toHaveLength(1);
      // The sample resting heart rates (P11): the same opt-in, the debug manifest only, exactly once
      expect(debugManifest().match(new RegExp(WRITE_RESTING_HEART_RATE.replace(/\./g, '\\.'), 'g'))).toHaveLength(1);
      expect(perms(out).filter((p) => p.startsWith('android.permission.health.WRITE_'))).toEqual([WRITE_EXERCISE, WRITE_WEIGHT, WRITE_HYDRATION]);
      expect(debugManifest()).toContain('android.permission.SYSTEM_ALERT_WINDOW');
    });

    it('a later prebuild without the flag removes the dev writes again', async () => {
      const devXml = applyDebugManifest(DEBUG_TEMPLATE, { devWrite: true });
      expect(devXml).toContain(WRITE_STEPS);
      expect(devXml).toContain(WRITE_WEIGHT);
      expect(devXml).toContain(WRITE_SLEEP);
      expect(devXml).toContain(WRITE_RESTING_HEART_RATE);
      // Older prebuilds' blocks (WRITE_STEPS alone; with WRITE_WEIGHT; with WRITE_SLEEP, before P11) are cleaned up too
      const marker = '    <!-- nokaru: health connect dev write (NOKARU_HC_DEV_WRITE=1) -->\n';
      const line = (p) => `    <uses-permission android:name="${p}"/>\n`;
      for (const olderBlock of [marker + line(WRITE_STEPS), marker + line(WRITE_STEPS) + line(WRITE_WEIGHT), marker + line(WRITE_STEPS) + line(WRITE_WEIGHT) + line(WRITE_SLEEP)]) {
        expect(applyDebugManifest(DEBUG_TEMPLATE.replace(/(<manifest\b[^>]*>\n?)/, `$1${olderBlock}`), { devWrite: false })).toBe(DEBUG_TEMPLATE);
        expect(applyDebugManifest(DEBUG_TEMPLATE.replace(/(<manifest\b[^>]*>\n?)/, `$1${olderBlock}`), { devWrite: true })).toBe(devXml);
      }
      expect(applyDebugManifest(applyDebugManifest(devXml, { devWrite: true }), { devWrite: true })).toBe(devXml);
      fs.writeFileSync(path.join(root, 'android/app/src/debug/AndroidManifest.xml'), devXml);
      await runMods(root);
      expect(debugManifest()).toBe(DEBUG_TEMPLATE);
    });
  });
});
