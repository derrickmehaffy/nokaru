import type { ExpoConfig } from 'expo/config';

// Kept in this file: Expo transpiles app.config.ts on its own and can't resolve sibling .ts imports.
/**
 * Android App Links for the email links (docs/contracts/auth-endpoints.md,
 * "App Links the app must claim"). Pure so it can be unit-tested; app.config.ts
 * feeds it EXPO_PUBLIC_SERVER_URL at build time.
 */
export interface IntentFilter {
  action: 'VIEW';
  autoVerify: true;
  data: { scheme: 'https'; host: string; port?: string; pathPrefix: string }[];
  category: ('BROWSABLE' | 'DEFAULT')[];
}

/** Paths the server's emails link to. The reset token is the last path segment. */
export const APP_LINK_PATH_PREFIXES = ['/api/auth/verify-email', '/api/auth/reset-password/'] as const;

/**
 * https only: an unset, malformed or http (dev) server URL yields no filters
 * (the `nokaru://` scheme alone still works). Path, query and trailing slashes
 * on the URL are ignored; only the host (and a non-default port) is used.
 */
export function appLinkFilters(serverUrl: string | undefined): IntentFilter[] {
  const raw = serverUrl?.trim();
  if (!raw) return [];
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return [];
  }
  if (url.protocol !== 'https:' || !url.hostname) return [];
  return [
    {
      action: 'VIEW',
      autoVerify: true,
      data: APP_LINK_PATH_PREFIXES.map((pathPrefix) => ({
        scheme: 'https' as const,
        host: url.hostname,
        ...(url.port ? { port: url.port } : {}),
        pathPrefix,
      })),
      category: ['BROWSABLE', 'DEFAULT'],
    },
  ];
}

// App Links need the server host at build time (intent filters are baked into
// the manifest). Dev builds (http or unset) get the nokaru:// scheme only.
const intentFilters = appLinkFilters(process.env.EXPO_PUBLIC_SERVER_URL);

/**
 * Dev-host http (localhost, 127.0.0.1, 10.0.2.2) is opt-in per build: the
 * network security plugin reads NOKARU_ALLOW_DEV_HTTP at prebuild time, and the
 * JS reads EXPO_PUBLIC_ALLOW_DEV_HTTP (inlined) or this `extra` mirror. Release
 * builds set neither: no cleartext at all.
 */
export const allowDevHttp =
  process.env.NOKARU_ALLOW_DEV_HTTP === '1' || process.env.EXPO_PUBLIC_ALLOW_DEV_HTTP === '1';

/**
 * SEC-019: the dev client's generated `exp+nokaru://` scheme (expo-dev-client adds it to the
 * manifest by default) is registered only in dev-client prebuilds: NOKARU_DEV_CLIENT=1, or the
 * dev-http opt-in, which only dev-client builds set. A release-style prebuild sets neither.
 */
export const addDevClientScheme = process.env.NOKARU_DEV_CLIENT === '1' || allowDevHttp;

/**
 * SEC-018: permissions Expo's defaults and libraries merge in that the app never uses. Prebuild
 * writes each as `tools:node="remove"`, so the merged manifest has none of them.
 */
/**
 * Permissions the app never uses: Expo defaults (SEC-018) and ones merged in by libraries
 * (biometrics from expo-secure-store, the Play install referrer, launcher badge counters).
 * Each becomes `tools:node="remove"` in the manifest. Re-allow one only with a feature that needs it.
 */
export const BLOCKED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.USE_BIOMETRIC',
  'android.permission.USE_FINGERPRINT',
  'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
  'android.permission.READ_APP_BADGE',
  'com.anddoes.launcher.permission.UPDATE_COUNT',
  'com.htc.launcher.permission.READ_SETTINGS',
  'com.htc.launcher.permission.UPDATE_SHORTCUT',
  'com.huawei.android.launcher.permission.CHANGE_BADGE',
  'com.huawei.android.launcher.permission.READ_SETTINGS',
  'com.huawei.android.launcher.permission.WRITE_SETTINGS',
  'com.majeur.launcher.permission.UPDATE_BADGE',
  'com.oppo.launcher.permission.READ_SETTINGS',
  'com.oppo.launcher.permission.WRITE_SETTINGS',
  'com.sec.android.provider.badge.permission.READ',
  'com.sec.android.provider.badge.permission.WRITE',
  'com.sonyericsson.home.permission.BROADCAST_BADGE',
  'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
  'me.everything.badger.permission.BADGE_COUNT_READ',
  'me.everything.badger.permission.BADGE_COUNT_WRITE',
  // FCM (merged by expo-notifications): the app only uses local notifications.
  'com.google.android.c2dm.permission.RECEIVE',
  // On-time rest alerts use SCHEDULE_EXACT_ALARM (user-granted, ANDROID_PERMISSIONS below).
  // Never USE_EXACT_ALARM: it is reserved for alarm-clock and calendar apps on Play.
  'android.permission.USE_EXACT_ALARM',
  // Location in the background: never. GPS distance (1.6) is while-in-use only, from a foreground
  // service started from the open app (design 2026-12-01-gps-distance §4).
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  // Every foreground-service type but location (GPS distance): blocked so no library brings one in.
  // FOREGROUND_SERVICE itself is declared (ANDROID_PERMISSIONS): any FGS needs it, and the typed
  // permission gates what can run (Security, 1.6).
  'android.permission.FOREGROUND_SERVICE_CAMERA',
  'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.FOREGROUND_SERVICE_HEALTH',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROCESSING',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
  // (FOREGROUND_SERVICE_MICROPHONE: blocked below, with voice logging's note)
  'android.permission.FOREGROUND_SERVICE_PHONE_CALL',
  'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.FOREGROUND_SERVICE_SYSTEM_EXEMPTED',
  // Screenshot detection and reading the photos: the app does neither. It only sets FLAG_SECURE
  // while the two-step setup key or backup codes are on screen (SEC-060), through its own module
  // (modules/nokaru-flag-secure), which needs no permission. Blocked so no library can bring them
  // back (expo-screen-capture merged all three, and was dropped in FS).
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.DETECT_SCREEN_CAPTURE',
  // Voice logging (#384 P12) uses the microphone only while the user taps the mic, in the
  // foreground: never a microphone foreground service (security's conditions).
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  // Music buttons on the gym screens (media controls level 1, modules/nokaru-media-keys) send media
  // keys, which needs no permission. Never a notification listener (level 2, dropped): it would read
  // every notification on the phone. Blocked so no library can bring one in.
  'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
] as const;

/**
 * Permissions the app adds on top of what Expo and its libraries declare:
 * - SCHEDULE_EXACT_ALARM: on-time rest alerts (setAlarmClock), granted by the user under "Alarms &
 *   reminders"; without it the rest notification stays inexact;
 * - RECORD_AUDIO: voice logging (#384 P12, modules/nokaru-speech), asked on the first tap of the
 *   log box's mic. On-device recognition only: the audio never leaves the phone;
 * - GPS distance (1.6): fine and coarse location (the user picks precise or approximate, while in
 *   use only), and a foreground service of type location (modules/nokaru-rest-countdown declares
 *   the same; pinned here so a release can't gain or lose one quietly);
 * - POST_PROMOTED_NOTIFICATIONS: the gym session card's Android 16 Live Update (Research 38 item 2,
 *   modules/nokaru-rest-countdown): an install-time permission that only lets the ongoing card ask
 *   to be promoted (the status-bar chip, the always-on display). No new data, no new action.
 */
export const ANDROID_PERMISSIONS = [
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.RECORD_AUDIO',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_PROMOTED_NOTIFICATIONS',
] as const;


/** R8 keep rules for release builds (see expo-build-properties below; tested in appConfig.test.ts). */
export const RELEASE_KEEP_RULES = [
  '# Room (via WorkManager): R8 full mode drops the no-arg constructor Room builds by reflection',
  '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
  '# WorkManager internals (its database, schedulers and workers are created by reflection)',
  '-keep class androidx.work.impl.** { *; }',
].join('\n');

const config: ExpoConfig = {
  name: 'Nokaru',
  slug: 'nokaru',
  scheme: 'nokaru',
  // versionCode must rise for every APK that installs over the last one (0.1.0-proto shipped 1.0.0, code 1); versionName rises too.
  version: '1.9.5',
  orientation: 'default',
  icon: './assets/nokaru-icon-1024.png',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'app.nokaru',
    versionCode: 10905,
    adaptiveIcon: {
      foregroundImage: './assets/nokaru-icon-foreground-1024.png',
      monochromeImage: './assets/nokaru-icon-monochrome-1024.png',
      backgroundColor: '#131917',
    },
    predictiveBackGestureEnabled: false,
    // Never back up the token, outbox or caches (also forced in the manifest by withNetworkSecurity).
    allowBackup: false,
    permissions: [...ANDROID_PERMISSIONS],
    blockedPermissions: [...BLOCKED_PERMISSIONS],
    ...(intentFilters.length ? { intentFilters } : {}),
  },
  plugins: [
    'expo-router',
    ['expo-dev-client', { addGeneratedScheme: addDevClientScheme }],
    './plugins/withReleaseSigning',
    './plugins/withReleaseGuard',
    // A minified, debug-signed qa build type for the local smoke flows: only in a NOKARU_QA=1
    // prebuild, never released (plugins/withQaBuildType.js)
    './plugins/withQaBuildType',
    './plugins/withNetworkSecurity',
    // The share card's provider serves only the cache's share/ folder (expo-sharing's own paths are wider)
    './plugins/withSharePaths',
    // Launcher app shortcuts (long-press the icon): Log food, Log weight, Start workout
    './plugins/withAppShortcuts',
    // The "Nokaru: quick log" home and cover-screen widget (react-native-android-widget, with our
    // receiver from modules/nokaru-widget-link). No permission.
    './plugins/withQuickLogWidget',
    [
      'expo-splash-screen',
      {
        image: './assets/nokaru-splash-1024.png',
        imageWidth: 112,
        resizeMode: 'contain',
        backgroundColor: '#0A0E0D',
        dark: {
          image: './assets/nokaru-splash-1024.png',
          backgroundColor: '#0A0E0D',
        },
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          minSdkVersion: 26,
          targetSdkVersion: 37,
          // Release builds are minified by R8 (full mode). WorkManager (expo-background-task, #121)
          // pulls in Room 2.6.1, whose consumer rule keeps RoomDatabase subclasses but not their
          // no-arg constructor, and WorkManager builds WorkDatabase_Impl by reflection: v1.2.0
          // crashed on launch (NoSuchMethodException WorkDatabase_Impl.<init>). Keep both.
          extraProguardRules: RELEASE_KEEP_RULES,
        },
      },
    ],
    ['expo-navigation-bar', { enforceContrast: false }],
    'expo-sqlite',
    'expo-font',
    'expo-secure-store',
    // Label photos take stills only. RECORD_AUDIO is declared for voice logging (ANDROID_PERMISSIONS),
    // so the picker isn't told to block it (its `microphonePermission: false` would remove it).
    'expo-image-picker',
    // Health Connect (steps read). Ours FIRST: Expo runs mods in reverse plugin order, and ours
    // rewrites the library's rationale filters (see plugins/withHealthPrivacyRationale.js).
    './plugins/withHealthPrivacyRationale',
    'react-native-health-connect',
  ],
  extra: { allowDevHttp },
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
