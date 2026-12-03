/**
 * The waist and photo nudges inside the Monday check-in (the reminder budget, #495): never their own
 * notification, off until turned on in Settings › Reminders; waist when none in 14 days, photos when
 * photos are on and none in 28 days; the button closes the check-in and goes there.
 */
import { Text } from 'react-native';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { Stack } from 'expo-router';

import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import type { Db } from '@/data/db';
import { setDbChangeSource } from '@/data/live';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { bodyMeasurements } from '@/features/progress/body/schema';
import { PHOTOS_ON_KEY } from '@/features/progress/body/photos/files';
import { bodyPhotos } from '@/features/progress/body/photos/schema';
import { REMINDERS_KEY, reloadReminderPrefs, setReminderPref } from '@/features/reminders/prefs';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { CheckInNudges } from '../cards/Nudges';

jest.mock('../../../../modules/nokaru-body-camera', () => ({
  __esModule: true,
  default: { photosUri: () => 'file:///nb/body', keep: jest.fn(), remove: jest.fn(), names: () => [], clear: jest.fn() },
  BodyCameraView: null,
}));

const TODAY = '2026-11-30';
let db: Db;
const onClose = jest.fn();
let n = 0;
const waist = (localDate: string) =>
  db.insert(bodyMeasurements).values({ clientId: `b0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, updatedAt: 'x', localDate, measuredAt: `${localDate}T08:00:00.000Z`, waistCm: 90 }).run();

async function render() {
  function Root() {
    return (
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    );
  }
  await renderRouter(
    { _layout: Root, index: () => <CheckInNudges db={db} today={TODAY} onClose={onClose} />, progress: () => <Text>Progress screen</Text>, 'body-photos': () => <Text>Photos screen</Text> },
    { initialUrl: '/' },
  );
}

beforeEach(() => {
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  Storage.removeItemSync(REMINDERS_KEY);
  Storage.removeItemSync(PHOTOS_ON_KEY);
  reloadReminderPrefs();
  useAppConfig.setState({ bodyMeasurements: true });
  onClose.mockClear();
});
afterEach(() => {
  resetAppConfig();
  setDbChangeSource(null);
});

it('off by default: nothing, even when a waist and a photo are long due', async () => {
  Storage.setItemSync(PHOTOS_ON_KEY, '1');
  await render();
  expect(screen.queryByTestId('card-nudges')).toBeNull();
});

it('waist: when none in the last 14 days; the button closes the check-in and opens Progress', async () => {
  setReminderPref('waist', { on: true });
  waist('2026-11-16'); // 14 days before: due
  await render();
  expect(screen.getByTestId('checkin-nudge-waist')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('checkin-nudge-waist-go'));
  expect(onClose).toHaveBeenCalled();
  expect(await screen.findByText('Progress screen')).toBeOnTheScreen();
});

it('waist measured in the last 14 days: no nudge', async () => {
  setReminderPref('waist', { on: true });
  waist('2026-11-17');
  await render();
  expect(screen.queryByTestId('checkin-nudge-waist')).toBeNull();
});

it('photos: only with photos on, and none in 28 days', async () => {
  setReminderPref('photos', { on: true });
  await render();
  expect(screen.queryByTestId('checkin-nudge-photos')).toBeNull(); // photos aren't on
  Storage.setItemSync(PHOTOS_ON_KEY, '1');
  db.insert(bodyPhotos).values({ localDate: '2026-11-10', pose: 'front', file: `${'a'.repeat(32)}.jpg` }).run();
  await render();
  expect(screen.queryByTestId('checkin-nudge-photos')).toBeNull(); // 20 days ago
});

it('photos: due after 28 days; the button opens the photos', async () => {
  setReminderPref('photos', { on: true });
  Storage.setItemSync(PHOTOS_ON_KEY, '1');
  db.insert(bodyPhotos).values({ localDate: '2026-11-02', pose: 'front', file: `${'a'.repeat(32)}.jpg` }).run();
  await render();
  await fireEvent.press(screen.getByTestId('checkin-nudge-photos-go'));
  expect(await screen.findByText('Photos screen')).toBeOnTheScreen();
});
