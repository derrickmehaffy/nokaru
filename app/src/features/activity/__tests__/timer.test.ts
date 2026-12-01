import Storage from 'expo-sqlite/kv-store';

import {
  ACTIVITY_DRAFT_KEY,
  chronometerBase,
  clearActivityDraft,
  clockText,
  finish,
  isPaused,
  loadActivityDraft,
  MAX_SESSION_MS,
  movingMs,
  pause,
  resume,
  saveActivityDraft,
  start,
} from '../timer';

const T = Date.parse('2026-12-02T15:00:00.000Z');
const MIN = 60_000;

describe('workout timer', () => {
  it('moving time excludes pauses, an open pause counts to now, and the end freezes it', () => {
    let d = start('walk', 'c1', T);
    expect(movingMs(d, T + 10 * MIN)).toBe(10 * MIN);
    d = pause(d, T + 10 * MIN);
    expect(isPaused(d)).toBe(true);
    expect(movingMs(d, T + 15 * MIN)).toBe(10 * MIN);
    d = resume(d, T + 15 * MIN);
    expect(isPaused(d)).toBe(false);
    expect(movingMs(d, T + 20 * MIN)).toBe(15 * MIN);
    d = finish(d, T + 30 * MIN);
    expect(movingMs(d, T + 99 * MIN)).toBe(25 * MIN);
  });

  it('finishing while paused closes the pause at the end', () => {
    let d = pause(start('run', 'c1', T), T + 5 * MIN);
    d = finish(d, T + 9 * MIN);
    expect(d.pauses).toEqual([{ from: T + 5 * MIN, to: T + 9 * MIN }]);
    expect(movingMs(d, T + 9 * MIN)).toBe(5 * MIN);
  });

  it('pause and resume are idempotent; nothing changes after the end', () => {
    let d = start('ride', 'c1', T);
    d = resume(d, T + MIN);
    expect(d.pauses).toEqual([]);
    d = pause(pause(d, T + MIN), T + 2 * MIN);
    expect(d.pauses).toHaveLength(1);
    const done = finish(d, T + 3 * MIN);
    expect(pause(done, T + 4 * MIN)).toBe(done);
    expect(finish(done, T + 9 * MIN)).toBe(done);
  });

  it('the chronometer base is the start plus the paused time (now − base = moving time)', () => {
    let d = start('walk', 'c1', T);
    d = resume(pause(d, T + 2 * MIN), T + 5 * MIN);
    const now = T + 12 * MIN;
    expect(now - chronometerBase(d, now)).toBe(movingMs(d, now));
  });

  it('a session is capped at 24 h', () => {
    const d = finish(start('hike', 'c1', T), T + 30 * 3600_000);
    expect(d.endedAt).toBe(T + MAX_SESSION_MS);
    expect(movingMs(d, T + 40 * 3600_000)).toBe(MAX_SESSION_MS);
  });

  it('clock text: m:ss under an hour, h:mm:ss after', () => {
    expect([clockText(0), clockText(754_000), clockText(3_723_000)]).toEqual(['0:00', '12:34', '1:02:03']);
  });

  it('persists across a restart; a malformed draft reads as none', () => {
    clearActivityDraft();
    expect(loadActivityDraft()).toBeNull();
    const d = pause(start('swim', 'c1', T), T + MIN);
    saveActivityDraft(d);
    expect(loadActivityDraft()).toEqual(d);
    Storage.setItemSync(ACTIVITY_DRAFT_KEY, JSON.stringify({ ...d, type: 'skydive' }));
    expect(loadActivityDraft()).toBeNull();
    clearActivityDraft();
  });
});

describe('account wipe', () => {
  it('clearAccountDeviceState forgets a workout in progress (it never carries over to another account)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { clearAccountDeviceState } = require('@/auth/accountDeviceState') as typeof import('@/auth/accountDeviceState');
    saveActivityDraft(start('walk', 'c1', T));
    expect(loadActivityDraft()).not.toBeNull();
    clearAccountDeviceState();
    expect(loadActivityDraft()).toBeNull();
  });

  it('and the import setting: the next account opts in itself (security, B2)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { clearAccountDeviceState } = require('@/auth/accountDeviceState') as typeof import('@/auth/accountDeviceState');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const imp = require('../import') as typeof import('../import');
    imp.setImportOn(true);
    imp.setImportHistory(true);
    expect(imp.importOn()).toBe(true);
    clearAccountDeviceState();
    expect(imp.importOn()).toBe(false);
    expect(imp.importHistoryOn()).toBe(false);
  });
});

describe('type tile icons', () => {
  it('every icon is a glyph in the bundled Material Symbols font (an unknown name draws as text)', () => {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const fs = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');
    const { TYPE_ICON } = require('../copy') as typeof import('../copy');
    /* eslint-enable @typescript-eslint/no-require-imports */
    const font = fs.readFileSync(
      path.join(__dirname, '../../../../node_modules/@expo-google-fonts/material-symbols-rounded/400Regular/MaterialSymbolsRounded_400Regular.ttf'),
    );
    // The glyph names are in the font's post table as plain ASCII, each prefixed by its length
    const has = (name: string) => font.includes(Buffer.concat([Buffer.from([name.length]), Buffer.from(name, 'ascii')]));
    expect(has('elliptical')).toBe(false);
    for (const icon of Object.values(TYPE_ICON)) expect([icon, has(icon)]).toEqual([icon, true]);
  });
});
