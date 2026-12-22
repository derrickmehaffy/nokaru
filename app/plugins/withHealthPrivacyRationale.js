// Config plugin: Health Connect permissions and the privacy-rationale screen.
//
// Health Connect shows a privacy-policy link on Nokaru's permission screen. Tapping it starts:
//   - Android 13 and lower: an activity handling androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE;
//   - Android 14 and higher: an activity-alias guarded by START_VIEW_PERMISSION_USAGE that handles
//     android.intent.action.VIEW_PERMISSION_USAGE in the HEALTH_PERMISSIONS category.
//
// react-native-health-connect's own plugin points both at MainActivity, which would just open the
// app. This plugin removes both and routes them to a small HealthPrivacyActivity that opens
// PRIVACY_POLICY_URL in the browser and finishes.
//
// ORDER: list this plugin BEFORE "react-native-health-connect" in app.config.ts. Expo runs mods
// in reverse plugin order (the last plugin's mod runs first), and this one has to run on the
// library's output. plugins/__tests__/withHealthPrivacyRationale.test.js pins the order.
//
// Permissions: exactly HEALTH_PERMISSIONS: HEALTH_READS (steps, plus the 1.4.0 workout reads of docs/contracts/activity.md
// §4: exercise, heart rate, active calories, distance, and history for imports past 30 days). Each is
// declared only by the change that uses it (Play's Health Connect review expects every declared
// permission to be used) and asked for only where it's used. The writes, HEALTH_WRITES: WRITE_EXERCISE
// for "Save gym sessions to Health Connect" (docs/contracts/gym.md, #168), and WRITE_WEIGHT and
// WRITE_HYDRATION for "Save weigh-ins" and "Save water" (#957), each asked only when the user turns
// its switch on. Every other write is dev-only: WRITE_STEPS
// (for the dev-options sample writer) only when NOKARU_HC_DEV_WRITE=1 at prebuild, and then only in
// the debug source set's manifest (app/src/debug), so a release build can never ask for it.
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

/** The one place the Health Connect privacy-policy URL is defined. */
const PRIVACY_POLICY_URL = 'https://nokaru.app/privacy/#health-connect';

const ACTIVITY_CLASS = 'HealthPrivacyActivity';
const ACTIVITY_NAME = `.${ACTIVITY_CLASS}`;
const ALIAS_NAME = '.HealthPermissionUsageActivity';
const RATIONALE_ACTION = 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE';
const VIEW_PERMISSION_USAGE = 'android.intent.action.VIEW_PERMISSION_USAGE';
const HEALTH_PERMISSIONS_CATEGORY = 'android.intent.category.HEALTH_PERMISSIONS';
const START_VIEW_PERMISSION_USAGE = 'android.permission.START_VIEW_PERMISSION_USAGE';
const HEALTH_PERMISSION_PREFIX = 'android.permission.health.';
const READ_STEPS = 'android.permission.health.READ_STEPS';
const WRITE_STEPS = 'android.permission.health.WRITE_STEPS';
/** Dev-only too (P3): the sample weigh-ins writer, under the same opt-in and in the debug manifest only. */
const WRITE_WEIGHT = 'android.permission.health.WRITE_WEIGHT';
/** Dev-only too (P7): the sample nights writer, under the same opt-in and in the debug manifest only. */
const WRITE_SLEEP = 'android.permission.health.WRITE_SLEEP';
/** Dev-only too (P11): the sample resting heart rates, under the same opt-in, debug manifest only. */
const WRITE_RESTING_HEART_RATE = 'android.permission.health.WRITE_RESTING_HEART_RATE';
/** Every dev-only write permission, in the order they're written. */
const DEV_WRITES = [WRITE_STEPS, WRITE_WEIGHT, WRITE_SLEEP, WRITE_RESTING_HEART_RATE];
/** Every Health Connect permission the app declares (all reads). The privacy page names these. */
const HEALTH_READS = [
  READ_STEPS,
  'android.permission.health.READ_EXERCISE',
  'android.permission.health.READ_HEART_RATE',
  'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
  // Total calories (1.7, #496): a workout's own window only, when a watch writes no active figure
  'android.permission.health.READ_TOTAL_CALORIES_BURNED',
  'android.permission.health.READ_DISTANCE',
  'android.permission.health.READ_HEALTH_DATA_HISTORY',
  // Weigh-ins from a smart scale (backlog P3): asked only when the user turns on Weight from your scale
  'android.permission.health.READ_WEIGHT',
  // Sleep nights (P7): asked only when the user turns on Sleep from your watch
  'android.permission.health.READ_SLEEP',
  // The recovery hint (P11): asked only when the user turns it on; either alone is enough
  'android.permission.health.READ_RESTING_HEART_RATE',
  'android.permission.health.READ_HEART_RATE_VARIABILITY',
];
/** Gym sessions to Health Connect (gym.md, #168). Release gate: Play's declaration and the privacy page first. */
const WRITE_EXERCISE = 'android.permission.health.WRITE_EXERCISE';
/**
 * #957: weigh-ins and water to Health Connect, each asked only from its own switch (off by default).
 * WRITE_WEIGHT is also in DEV_WRITES for the sample writer; the merged manifest has it once.
 * Release gate: Play's declaration and the privacy page first.
 */
const WRITE_HYDRATION = 'android.permission.health.WRITE_HYDRATION';
/** Every Health Connect write the app declares in the main manifest: gym sessions, weigh-ins and water. */
const HEALTH_WRITES = [WRITE_EXERCISE, WRITE_WEIGHT, WRITE_HYDRATION];
/** Every Health Connect permission in the main manifest: the reads, then the one write. */
const HEALTH_PERMISSIONS = [...HEALTH_READS, ...HEALTH_WRITES];
const DEV_WRITE_MARKER = '<!-- nokaru: health connect dev write (NOKARU_HC_DEV_WRITE=1) -->';

/** True when this prebuild opts in to the dev-only WRITE_STEPS permission. */
function allowDevWrite(env = process.env) {
  return env.NOKARU_HC_DEV_WRITE === '1';
}

const actionsOf = (filter) => (filter.action || []).map((a) => a.$['android:name']);
const handles = (el, action) => (el['intent-filter'] || []).some((f) => actionsOf(f).includes(action));

/** Mutates the parsed main manifest: rationale activity + alias, HEALTH_PERMISSIONS as the only health permissions. */
function applyManifest(manifest) {
  const root = manifest.manifest;
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);

  // Drop every rationale filter (the library adds one to MainActivity) and our own earlier activity.
  app.activity = (app.activity || []).filter((a) => a.$['android:name'] !== ACTIVITY_NAME);
  for (const activity of app.activity) {
    if (!activity['intent-filter']) continue;
    activity['intent-filter'] = activity['intent-filter'].filter((f) => !actionsOf(f).includes(RATIONALE_ACTION));
    if (activity['intent-filter'].length === 0) delete activity['intent-filter'];
  }
  // Drop every VIEW_PERMISSION_USAGE alias (the library's ViewPermissionUsageActivity) and our own.
  app['activity-alias'] = (app['activity-alias'] || []).filter(
    (a) => a.$['android:name'] !== ALIAS_NAME && !handles(a, VIEW_PERMISSION_USAGE),
  );

  app.activity.push({
    $: {
      'android:name': ACTIVITY_NAME,
      'android:exported': 'true',
      'android:excludeFromRecents': 'true',
      'android:noHistory': 'true',
      'android:theme': '@android:style/Theme.Translucent.NoTitleBar',
    },
    'intent-filter': [{ action: [{ $: { 'android:name': RATIONALE_ACTION } }] }],
  });
  // An alias must come after its target activity: 'activity-alias' is serialised after 'activity'.
  app['activity-alias'].push({
    $: {
      'android:name': ALIAS_NAME,
      'android:exported': 'true',
      'android:targetActivity': ACTIVITY_NAME,
      'android:permission': START_VIEW_PERMISSION_USAGE,
    },
    'intent-filter': [
      {
        action: [{ $: { 'android:name': VIEW_PERMISSION_USAGE } }],
        category: [{ $: { 'android:name': HEALTH_PERMISSIONS_CATEGORY } }],
      },
    ],
  });

  root['uses-permission'] = (root['uses-permission'] || []).filter(
    (p) => !p.$['android:name'].startsWith(HEALTH_PERMISSION_PREFIX),
  );
  for (const name of HEALTH_PERMISSIONS) root['uses-permission'].push({ $: { 'android:name': name } });
  return manifest;
}

const DEBUG_MANIFEST_SKELETON = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
</manifest>
`;

/** The debug source set's manifest text, with the dev write block (DEV_WRITES) present only when devWrite. */
function applyDebugManifest(xml, { devWrite }) {
  const block = `    ${DEV_WRITE_MARKER}\n${DEV_WRITES.map((p) => `    <uses-permission android:name="${p}"/>\n`).join('')}`;
  // Any earlier prebuild's block (WRITE_STEPS alone, then with WRITE_WEIGHT): the marker and the dev
  // write lines right after it, whatever they were
  const marker = DEV_WRITE_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const anyBlock = new RegExp(`    ${marker}\\n(?:    <uses-permission android:name="android\\.permission\\.health\\.WRITE_[A-Z_]+"/>\\n)*`, 'g');
  let out = (xml || DEBUG_MANIFEST_SKELETON).replace(anyBlock, '');
  if (devWrite) out = out.replace(/(<manifest\b[^>]*>\n?)/, `$1${block}`);
  return out;
}

/** Kotlin source of the rationale activity: open the privacy policy in the browser, then finish. */
function buildActivitySource(packageName, url = PRIVACY_POLICY_URL) {
  return `// Generated by plugins/withHealthPrivacyRationale.js. Do not edit.
package ${packageName}

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

/** Health Connect's "privacy policy" link lands here: show Nokaru's policy, then get out of the way. */
class ${ACTIVITY_CLASS} : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PRIVACY_POLICY_URL)).addCategory(Intent.CATEGORY_BROWSABLE))
    } catch (e: ActivityNotFoundException) {
      Toast.makeText(this, "Privacy policy: $PRIVACY_POLICY_URL", Toast.LENGTH_LONG).show()
    }
    finish()
  }

  companion object {
    const val PRIVACY_POLICY_URL = "${url}"
  }
}
`;
}

const withHealthPrivacyRationale = (config) => {
  const devWrite = allowDevWrite();
  config = withAndroidManifest(config, (cfg) => {
    applyManifest(cfg.modResults);
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const packageName = cfg.android?.package;
      if (!packageName) throw new Error('withHealthPrivacyRationale: android.package is required');
      const appDir = path.join(cfg.modRequest.platformProjectRoot, 'app/src');

      const kt = path.join(appDir, 'main/java', ...packageName.split('.'), `${ACTIVITY_CLASS}.kt`);
      fs.mkdirSync(path.dirname(kt), { recursive: true });
      fs.writeFileSync(kt, buildActivitySource(packageName));

      const debugManifest = path.join(appDir, 'debug/AndroidManifest.xml');
      const before = fs.existsSync(debugManifest) ? fs.readFileSync(debugManifest, 'utf8') : null;
      if (before !== null || devWrite) {
        fs.mkdirSync(path.dirname(debugManifest), { recursive: true });
        fs.writeFileSync(debugManifest, applyDebugManifest(before, { devWrite }));
      }
      return cfg;
    },
  ]);
};

module.exports = withHealthPrivacyRationale;
module.exports.allowDevWrite = allowDevWrite;
module.exports.applyManifest = applyManifest;
module.exports.applyDebugManifest = applyDebugManifest;
module.exports.buildActivitySource = buildActivitySource;
module.exports.PRIVACY_POLICY_URL = PRIVACY_POLICY_URL;
module.exports.READ_STEPS = READ_STEPS;
module.exports.HEALTH_READS = HEALTH_READS;
module.exports.HEALTH_WRITES = HEALTH_WRITES;
module.exports.HEALTH_PERMISSIONS = HEALTH_PERMISSIONS;
module.exports.WRITE_EXERCISE = WRITE_EXERCISE;
module.exports.WRITE_HYDRATION = WRITE_HYDRATION;
module.exports.WRITE_STEPS = WRITE_STEPS;
module.exports.WRITE_WEIGHT = WRITE_WEIGHT;
module.exports.WRITE_SLEEP = WRITE_SLEEP;
module.exports.WRITE_RESTING_HEART_RATE = WRITE_RESTING_HEART_RATE;
