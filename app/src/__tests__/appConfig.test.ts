/**
 * SEC-018 / SEC-019 on the resolved Expo config (what prebuild writes to the
 * manifest). The prebuilt manifest itself is checked by hand, see the PR notes.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { ExpoConfig } from 'expo/config';

const ENV_KEYS = ['NOKARU_DEV_CLIENT', 'NOKARU_ALLOW_DEV_HTTP', 'EXPO_PUBLIC_ALLOW_DEV_HTTP', 'NOKARU_QA', 'EXPO_PUBLIC_SERVER_URL'] as const;

function loadConfig(env: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}): ExpoConfig {
  const saved = ENV_KEYS.map((k) => [k, process.env[k]] as const);
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, env);
  try {
    let config: ExpoConfig | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
      config = (require('../../app.config') as { default: ExpoConfig }).default;
    });
    return config!;
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const devClientOptions = (config: ExpoConfig) => {
  const entry = config.plugins?.find((p) => Array.isArray(p) && p[0] === 'expo-dev-client');
  return Array.isArray(entry) ? (entry[1] as { addGeneratedScheme?: boolean }) : undefined;
};

describe('SEC-018: blocked permissions', () => {
  it('label photos: the camera, never the media library', () => {
    const config = loadConfig();
    const blocked = config.android?.blockedPermissions ?? [];
    expect(blocked).not.toContain('android.permission.CAMERA');
    expect(blocked).toEqual(expect.arrayContaining(['android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_EXTERNAL_STORAGE']));
  });

  it('voice logging (#384 P12): RECORD_AUDIO and nothing more, never a microphone service', () => {
    const config = loadConfig();
    // The app's own permissions are pinned exactly below ("declares exactly these additions")
    expect(config.android?.permissions).toContain('android.permission.RECORD_AUDIO');
    const blocked = config.android?.blockedPermissions ?? [];
    expect(blocked).not.toContain('android.permission.RECORD_AUDIO');
    // Never a microphone service. FOREGROUND_SERVICE itself is declared for GPS distance (1.6), and the
    // exact FGS set is pinned below (Security)
    expect(blocked).toContain('android.permission.FOREGROUND_SERVICE_MICROPHONE');
    // The picker must not block the microphone (its `microphonePermission: false` removes RECORD_AUDIO)
    const picker = config.plugins?.find((p) => p === 'expo-image-picker' || (Array.isArray(p) && p[0] === 'expo-image-picker'));
    expect(Array.isArray(picker) ? (picker[1] as { microphonePermission?: unknown }).microphonePermission : undefined).not.toBe(false);
  });

  it('blocks the unused Expo default permissions', () => {
    expect(loadConfig().android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ]),
    );
  });

  it('blocks library-merged permissions we never use (biometrics, install referrer, badges)', () => {
    const blocked = loadConfig().android?.blockedPermissions ?? [];
    expect(blocked).toEqual(
      expect.arrayContaining([
        'android.permission.USE_BIOMETRIC',
        'android.permission.USE_FINGERPRINT',
        'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
        'android.permission.READ_APP_BADGE',
        'com.sec.android.provider.badge.permission.WRITE',
        'me.everything.badger.permission.BADGE_COUNT_WRITE',
        'com.google.android.c2dm.permission.RECEIVE',
      ]),
    );
    expect(blocked.filter((p) => /launcher|badge|badger/i.test(p)).length).toBeGreaterThanOrEqual(16);
  });

  it('keeps what the app needs', () => {
    const blocked = loadConfig().android?.blockedPermissions ?? [];
    for (const p of ['INTERNET', 'ACCESS_NETWORK_STATE', 'POST_NOTIFICATIONS', 'VIBRATE', 'WAKE_LOCK', 'RECEIVE_BOOT_COMPLETED']) {
      expect(blocked.some((b) => b.endsWith('.' + p))).toBe(false);
    }
  });

  it('FS: blocks screenshot detection and photo reads (the app only sets FLAG_SECURE, which needs no permission)', () => {
    const config = loadConfig();
    for (const p of [
      'android.permission.DETECT_SCREEN_CAPTURE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_EXTERNAL_STORAGE',
    ]) {
      expect(config.android?.blockedPermissions).toContain(p);
      expect((config.android?.permissions ?? []).includes(p)).toBe(false);
    }
  });

  it('FS: the local FLAG_SECURE module declares no permission, and expo-screen-capture is gone', () => {
    const root = path.resolve(__dirname, '../..');
    const manifest = fs.readFileSync(path.join(root, 'modules/nokaru-flag-secure/android/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).not.toMatch(/uses-permission/);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.['expo-screen-capture']).toBeUndefined();
  });

  it('music buttons (media controls level 1): no permission, and never a notification listener', () => {
    const config = loadConfig();
    expect(config.android?.blockedPermissions).toContain('android.permission.BIND_NOTIFICATION_LISTENER_SERVICE');
    expect(config.android?.permissions ?? []).not.toContain('android.permission.BIND_NOTIFICATION_LISTENER_SERVICE');
    // The local module declares nothing: no permission, no service, no receiver.
    const manifest = fs.readFileSync(path.resolve(__dirname, '../../modules/nokaru-media-keys/android/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).not.toMatch(/uses-permission|<service|<receiver|<application/);
    expect(manifest).toMatch(/<manifest\s*\/>/);
  });

  it('never asks for them either', () => {
    const asked = loadConfig().android?.permissions ?? [];
    for (const p of ['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE']) {
      expect(asked.some((a) => a.endsWith(p))).toBe(false);
    }
  });
});

describe('on-time rest alerts: exact alarms', () => {
  it('declares exactly these additions: exact alarms, voice logging, GPS distance (location while in use, a location FGS) and the session card\'s Live Update', () => {
    const config = loadConfig();
    expect(config.android?.permissions).toEqual([
      'android.permission.SCHEDULE_EXACT_ALARM',
      'android.permission.RECORD_AUDIO',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.POST_PROMOTED_NOTIFICATIONS',
    ]);
    expect((config.android?.blockedPermissions ?? []).some((b) => b.endsWith('.SCHEDULE_EXACT_ALARM'))).toBe(false);
  });

  // Was "blocks FOREGROUND_SERVICE" until GPS distance (1.6) needed it: now the exact FGS set (Security)
  it('foreground services: location is the only type; every other FGS type and background location stay blocked', () => {
    const config = loadConfig();
    const asked = config.android?.permissions ?? [];
    const blocked = config.android?.blockedPermissions ?? [];
    expect(asked.filter((a) => a.includes('FOREGROUND_SERVICE'))).toEqual(['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_LOCATION']);
    expect(blocked).not.toContain('android.permission.FOREGROUND_SERVICE');
    expect(blocked).not.toContain('android.permission.FOREGROUND_SERVICE_LOCATION');
    for (const type of ['CAMERA', 'CONNECTED_DEVICE', 'DATA_SYNC', 'HEALTH', 'MEDIA_PLAYBACK', 'MEDIA_PROCESSING', 'MEDIA_PROJECTION', 'MICROPHONE', 'PHONE_CALL', 'REMOTE_MESSAGING', 'SPECIAL_USE', 'SYSTEM_EXEMPTED']) {
      expect(blocked).toContain(`android.permission.FOREGROUND_SERVICE_${type}`);
    }
    expect(blocked).toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
    expect(asked.some((a) => a.endsWith('ACCESS_BACKGROUND_LOCATION'))).toBe(false);
  });

  it('the GPS module’s manifest: exactly the location set, and one service: location, not exported, no intent filter (Security §11.1)', () => {
    const xml = fs.readFileSync(path.join(path.resolve(__dirname, '../..'), 'modules/nokaru-rest-countdown/android/src/main/AndroidManifest.xml'), 'utf8');
    const perms = [...xml.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map((m) => m[1]);
    expect(perms).toEqual([
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
    ]);
    const services = [...xml.matchAll(/<service[\s\S]*?\/>|<service[\s\S]*?<\/service>/g)].map((m) => m[0]);
    expect(services).toHaveLength(1);
    expect(services[0]).toContain('android:name="app.nokaru.restcountdown.WorkoutLocationService"');
    expect(services[0]).toContain('android:exported="false"');
    expect(services[0]).toContain('android:foregroundServiceType="location"');
    expect(services[0]).not.toContain('intent-filter');
    expect(xml).not.toMatch(/BACKGROUND_LOCATION/);
  });

  it('never USE_EXACT_ALARM: not asked, and blocked even if a library merges it', () => {
    const config = loadConfig();
    expect((config.android?.permissions ?? []).some((a) => a.endsWith('USE_EXACT_ALARM'))).toBe(false);
    expect(config.android?.blockedPermissions).toContain('android.permission.USE_EXACT_ALARM');
  });
});

describe('SEC-019: dev-client scheme', () => {
  it('a release-style prebuild registers no exp+nokaru scheme', () => {
    const config = loadConfig();
    expect(devClientOptions(config)).toEqual({ addGeneratedScheme: false });
    expect(config.scheme).toBe('nokaru');
  });

  it('a dev-client prebuild keeps it', () => {
    expect(devClientOptions(loadConfig({ NOKARU_DEV_CLIENT: '1' }))).toEqual({ addGeneratedScheme: true });
    expect(devClientOptions(loadConfig({ NOKARU_ALLOW_DEV_HTTP: '1' }))).toEqual({ addGeneratedScheme: true });
  });

  it('a qa prebuild (NOKARU_QA=1, plugins/withQaBuildType.js) registers none, and no App Links', () => {
    const config = loadConfig({ NOKARU_QA: '1', EXPO_PUBLIC_SERVER_URL: 'http://10.0.2.2:1337' });
    expect(devClientOptions(config)).toEqual({ addGeneratedScheme: false });
    expect(config.android?.intentFilters).toBeUndefined();
    expect(config.android?.allowBackup).toBe(false);
    expect(config.plugins).toContain('./plugins/withQaBuildType');
    // The http opt-in reaches a qa build's JS only through its Gradle step (scripts/build-qa.sh)
    expect(config.extra?.allowDevHttp).toBe(false);
  });
});

describe('release R8 keep rules (v1.2.0 launch crash)', () => {
  const buildProps = (config: ExpoConfig) => {
    const entry = config.plugins?.find((p) => Array.isArray(p) && p[0] === 'expo-build-properties');
    return Array.isArray(entry) ? (entry[1] as { android?: { extraProguardRules?: string } }) : undefined;
  };

  it("keeps Room's no-arg constructors and WorkManager's internals for the minified release", () => {
    const rules = buildProps(loadConfig())?.android?.extraProguardRules ?? '';
    expect(rules).toContain('-keep class * extends androidx.room.RoomDatabase { <init>(); }');
    expect(rules).toContain('-keep class androidx.work.impl.** { *; }');
  });
});
