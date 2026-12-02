/**
 * GPS distance privacy guards (design 2026-12-01-gps-distance §10 and §11, Security):
 *  - the bridge carries totals and an accuracy state only: no position field;
 *  - no latitude or longitude reaches JS, kv, logs or the notification;
 *  - the platform LocationManager only: no new Gradle dependency, no Play services location, no map
 *    or location SDK in the app.
 */
import fs from 'node:fs';
import path from 'node:path';

const app = path.resolve(__dirname, '../../../..');
const MODULE = path.join(app, 'modules/nokaru-rest-countdown');
const KOTLIN = path.join(MODULE, 'android/src/main/java/app/nokaru/restcountdown');
const read = (p: string) => fs.readFileSync(p, 'utf8');
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('the bridge', () => {
  it('WorkoutLocationSnapshot holds exactly a total, an accuracy state and a speed', () => {
    const ts = read(path.join(MODULE, 'index.ts'));
    const body = /export interface WorkoutLocationSnapshot \{([\s\S]*?)\n\}/.exec(ts)?.[1] ?? '';
    const keys = [...body.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1]);
    expect(keys).toEqual(['running', 'distanceM', 'accuracy', 'approximate', 'speedMps']);
    // The native map sent to JS has the same keys and nothing else
    const kt = read(path.join(KOTLIN, 'RestCountdownModule.kt'));
    const map = /snapshotMap\(s: WorkoutLocationSnapshot\)[\s\S]*?mapOf\(([\s\S]*?)\n {2}\)/.exec(kt)?.[1] ?? '';
    expect([...map.matchAll(/"(\w+)" to/g)].map((m) => m[1])).toEqual(keys);
  });
});

describe('no position outside the service', () => {
  const POSITION = /\b(latitude|longitude|lat|lng|lon|coords?|coordinates?)\b/i;

  it('the activity feature’s JS never names a coordinate (the distance twin’s pure maths aside)', () => {
    // data.test.ts names them only to assert the payload has none
    const allowed = new Set(['distance.ts', 'gpsDistance.test.ts', 'gpsPrivacy.test.ts', 'data.test.ts']);
    const files = walk(path.join(app, 'src/features/activity')).filter((f) => /\.(ts|tsx)$/.test(f) && !allowed.has(path.basename(f)));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect([path.relative(app, f), POSITION.test(read(f))]).toEqual([path.relative(app, f), false]);
    expect(POSITION.test(read(path.join(MODULE, 'index.ts')))).toBe(false);
  });

  it('native: only the service and the pure maths touch a position; nothing logs, and the file holds one number', () => {
    for (const f of walk(KOTLIN)) {
      const src = read(f);
      // No logging at all in the module (a Location must never reach logcat or a crash report)
      expect([path.basename(f), /\bLog\.[a-z]\(|println\(|printStackTrace/.test(src)]).toEqual([path.basename(f), false]);
      if (!['WorkoutLocationService.kt', 'WorkoutDistance.kt'].includes(path.basename(f))) {
        expect([path.basename(f), /\b(latitude|longitude)\b/.test(src)]).toEqual([path.basename(f), false]);
      }
    }
    const service = read(path.join(KOTLIN, 'WorkoutLocationService.kt'));
    // The only write: the rounded total
    expect([...service.matchAll(/writeText\((.*)\)\s*$/gm)].map((m) => m[1])).toEqual(['WorkoutDistance.rounded(m).toString()']);
    // A Fix never leaves the service: no Fix in the snapshot or the notification
    expect(/data class WorkoutLocationSnapshot\([^)]*Fix/.test(service)).toBe(false);
  });
});

describe('the location request', () => {
  it('asks for high accuracy on API 31+ (a BALANCED fused request never turns GPS on), 3 s and 2 m', () => {
    const service = read(path.join(KOTLIN, 'WorkoutLocationService.kt'));
    expect(service).toContain('LocationRequest.QUALITY_HIGH_ACCURACY');
    expect(service).toMatch(/INTERVAL_MS = 3_000L/);
    expect(service).toMatch(/MIN_DISTANCE_M = 2f/);
  });
});

describe('no third-party location or map SDK (§10)', () => {
  it('the module’s Gradle dependencies are unchanged: androidx.core and junit only', () => {
    const gradle = read(path.join(MODULE, 'android/build.gradle'));
    const block = /dependencies \{([\s\S]*?)\n\}/.exec(gradle)?.[1] ?? '';
    const deps = [...block.matchAll(/^\s*(\w+)\s+"([^"]+)"/gm)].map((m) => `${m[1]} ${m[2]}`);
    expect(deps).toEqual(['implementation androidx.core:core:1.13.1', 'testImplementation junit:junit:4.13.2']);
  });

  it('the app depends on no location or map library, and the lockfile has no Play services location', () => {
    const pkg = JSON.parse(read(path.join(app, 'package.json'))) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    for (const n of names) expect([n, /location|maps?\b|geolocation|mapbox|leaflet/i.test(n)]).toEqual([n, false]);
    expect(read(path.join(app, 'package-lock.json'))).not.toMatch(/play-services-location|expo-location|react-native-maps/);
  });
});
