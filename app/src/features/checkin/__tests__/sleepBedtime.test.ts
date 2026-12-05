/**
 * The bedtime the user aims for (review-share-sleep-media.md §3, option B): kept on this phone,
 * only the picker's times, and the account's: cleared with its data and on every sign-out.
 */
import Storage from 'expo-sqlite/kv-store';

import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { clearLocalSession } from '@/auth/state';
import { setDbChangeSource } from '@/data/live';
import { BEDTIME_CHOICES, readBedtime, saveBedtime, SLEEP_BEDTIME_KEY } from '../sleepBedtime';

beforeEach(() => Storage.removeItemSync(SLEEP_BEDTIME_KEY));
// A no-op feed, never the native one (the account wipe imports modules that listen)
afterEach(() => setDbChangeSource(() => () => undefined));

it('the picker runs evening first, 19:00 to 03:00 in 15-minute steps', () => {
  expect(BEDTIME_CHOICES[0]).toBe('19:00');
  expect(BEDTIME_CHOICES).toContain('23:45');
  expect(BEDTIME_CHOICES.indexOf('00:00')).toBe(BEDTIME_CHOICES.indexOf('23:45') + 1);
  expect(BEDTIME_CHOICES[BEDTIME_CHOICES.length - 1]).toBe('03:00');
});

it('saves and reads a picker time; null removes it; anything else is ignored', () => {
  expect(readBedtime()).toBeNull();
  saveBedtime('23:15');
  expect(readBedtime()).toBe('23:15');
  saveBedtime('12:00');
  expect(readBedtime()).toBe('23:15');
  Storage.setItemSync(SLEEP_BEDTIME_KEY, 'soon');
  expect(readBedtime()).toBeNull();
  saveBedtime('23:15');
  saveBedtime(null);
  expect(Storage.getItemSync(SLEEP_BEDTIME_KEY)).toBeNull();
});

it('a kv write that fails is quietly kept to this run, never a crash', () => {
  const spy = jest.spyOn(Storage, 'setItemSync').mockImplementation(() => {
    throw new Error('disk full');
  });
  try {
    expect(() => saveBedtime('23:15')).not.toThrow();
  } finally {
    spy.mockRestore();
  }
});

it('an account wipe forgets it', () => {
  saveBedtime('22:30');
  clearAccountDeviceState();
  expect(readBedtime()).toBeNull();
});

it('every sign-out forgets it', async () => {
  saveBedtime('22:30');
  await clearLocalSession();
  expect(readBedtime()).toBeNull();
});
