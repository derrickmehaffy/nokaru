/**
 * #1028: what the phone-only folder holds. The settings are an allowlist (a token or address stored
 * on the phone never joins), recovery nights carry their fields, progress photos are opt-in. Synthetic.
 */

import { createMemoryDb } from '@/data/db.memory';
import { resetRecoveryStateForTests, setRecoveryState } from '@/features/health/recovery/store';
import { bodyPhotos } from '@/features/progress/body/photos/schema';

import { hasProgressPhotos, periodEntries, phoneOnlyEntries, photoEntries, recoveryEntries, settingsOf, SETTINGS_KEYS } from '../sources';

jest.mock('@/features/progress/body/photos/data', () => ({ photoUri: (f: string) => (/^[0-9a-f]{32}\.jpg$/.test(f) ? `file:///photos/${f}` : null) }));

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('settings.json (an allowlist)', () => {
  it('lists exactly these keys, each a preference', () => {
    expect([...SETTINGS_KEYS]).toEqual([
      'activity.gps.byType',
      'activity.importOn',
      'body.photosOn',
      'checkin.sleepBedtime',
      'checkin.stepsAuto',
      'gym.musicButtons',
      'gym.numberPad',
      'gym.onePage',
      'gym.tickVibrate',
      'gym.warmupSets',
      'gym.workoutLayout',
      'hr.maxHr',
      'prefs.showBothUnits',
      'recipes.browse.sort',
      'reminders.v1',
      'water.settings',
      'widget.mode',
    ]);
  });

  it('never the sign-in token, the server address, ids or queues, whatever the phone holds', () => {
    const kv: Record<string, string> = {
      'auth.token': 'secret-token',
      'server.url': 'https://example.test',
      'widget.token': 'w-token',
      'auth.userId': '42',
      'gym.live.outbox': '[]',
      'water.settings': '{"goalMl":2000}',
      'prefs.showBothUnits': 'true',
      'recipes.browse.sort': 'az',
    };
    const out = settingsOf((k) => kv[k] ?? null);
    expect(out).toEqual({ 'water.settings': { goalMl: 2000 }, 'prefs.showBothUnits': true, 'recipes.browse.sort': 'az' });
    expect(JSON.stringify(out)).not.toMatch(/secret|token|example\.test/);
  });
});

describe('recovery nights', () => {
  afterEach(() => resetRecoveryStateForTests());

  it('date, resting heart rate, HRV and their apps, as JSON and CSV; none with no nights', () => {
    expect(recoveryEntries()).toEqual([]);
    setRecoveryState({ nights: [{ localDate: '2026-03-01', restingBpm: 52, restingOrigin: 'com.example.band', hrvLn: 4.1, hrvOrigin: null }] });
    const [jsonEntry, csvEntry] = recoveryEntries();
    expect(jsonEntry!.name).toBe('phone-only/recovery-nights.json');
    expect(JSON.parse(text((jsonEntry as { bytes: Uint8Array }).bytes))).toEqual([{ localDate: '2026-03-01', restingBpm: 52, restingFrom: 'com.example.band', hrvLn: 4.1, hrvFrom: null }]);
    expect(text((csvEntry as { bytes: Uint8Array }).bytes)).toBe('localDate,restingBpm,restingFrom,hrvLn,hrvFrom\n2026-03-01,52,com.example.band,4.1,\n');
  });
});

describe('Period dates (#975)', () => {
  it('the dates only, as JSON and CSV; none with no Period days', () => {
    expect(periodEntries([])).toEqual([]);
    const [j, c] = periodEntries(['2026-03-01', '2026-03-02']);
    expect(j!.name).toBe('phone-only/period-days.json');
    expect(JSON.parse(text((j as { bytes: Uint8Array }).bytes))).toEqual(['2026-03-01', '2026-03-02']);
    expect(text((c as { bytes: Uint8Array }).bytes)).toBe('localDate\n2026-03-01\n2026-03-02\n');
  });
});

describe('progress photos (opt-in)', () => {
  const file = (n: number) => `${String(n).padStart(32, 'a')}.jpg`;

  it('only when asked; named by date and pose, with a JSON of both', () => {
    const db = createMemoryDb();
    expect(hasProgressPhotos(db)).toBe(false);
    db.insert(bodyPhotos).values([
      { localDate: '2026-03-02', pose: 'front', file: file(1) },
      { localDate: '2026-03-02', pose: 'front', file: file(2) },
      { localDate: '2026-03-01', pose: 'side', file: file(3) },
      // An odd row: skipped on its own, the rest still go (QA 2 on #1121)
      { localDate: '2026-03-03', pose: 'up side down' as never, file: file(4) },
    ]).run();
    expect(hasProgressPhotos(db)).toBe(true);
    const names = (o: { photos: boolean }) => phoneOnlyEntries(db, o).map((e) => e.name);
    expect(names({ photos: false }).some((n) => n.includes('progress-photos'))).toBe(false);
    const opened: string[] = [];
    const entries = photoEntries(db, (uri) => {
      opened.push(uri);
      return { offset: 0, size: 0, readBytes: async () => new Uint8Array(), writeBytes: async () => undefined, close: () => undefined };
    }, () => 1000);
    expect(entries.map((e) => e.name)).toEqual([
      'phone-only/progress-photos.json',
      'phone-only/progress-photos/2026-03-01-side-1.jpg',
      'phone-only/progress-photos/2026-03-02-front-1.jpg',
      'phone-only/progress-photos/2026-03-02-front-2.jpg',
    ]);
    expect(JSON.parse(text((entries[0] as { bytes: Uint8Array }).bytes))[0]).toEqual({ file: 'progress-photos/2026-03-01-side-1.jpg', localDate: '2026-03-01', pose: 'side' });
    // Files are opened only when written, never up front
    expect(opened).toEqual([]);
  });
});
