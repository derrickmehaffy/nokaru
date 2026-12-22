/**
 * Progress photos (P10 PR B, design §4): off until turned on from the Body card after a plain-words
 * sheet; hidden without the photo module; the photos screen and the capture view hold FLAG_SECURE
 * (S3); every photo is drawn by BodyImage from the module's folder only (S2); Delete all says the
 * count; Settings › Sign out warns with the count first (S5).
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { lbToKg, type Profile } from '@nokaru/shared';
import * as ImagePicker from 'expo-image-picker';
import Storage from 'expo-sqlite/kv-store';
import fs from 'fs';
import path from 'path';

import BodyCaptureRoute from '@/app/body-capture';
import BodyPhotosRoute from '@/app/body-photos';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { resetWaterSettingsForTests } from '@/features/water/settings';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
import { photoCopy } from '@/features/progress/body/photos/copy';
import { PHOTOS_ON_KEY } from '@/features/progress/body/photos/files';
import { bodyPhotos } from '@/features/progress/body/photos/schema';
import { isScreenSecure } from '@/features/security/secureScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';

const mockFiles = new Set<string>();
jest.mock('../../../../modules/nokaru-body-camera', () => ({
  __esModule: true,
  default: {
    photosUri: () => 'file:///data/no_backup/body',
    keep: jest.fn(),
    remove: jest.fn((n: string) => mockFiles.delete(n)),
    names: jest.fn(() => [...mockFiles]),
    clear: jest.fn(() => mockFiles.clear()),
  },
  BodyCameraView: null,
}));
jest.mock('../../../../modules/nokaru-flag-secure', () => ({ __esModule: true, default: { setSecure: jest.fn() } }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const TZ = 'America/Los_Angeles';
const at = (hhmm: string, date = '2026-11-28') => Date.parse(`${date}T${hhmm}:00-08:00`);

// A fictional sample user, started at 140.4 lb on Nov 21.
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(145),
  goalWeightKg: lbToKg(102),
  startDate: '2026-07-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

const NAME = (c: string) => `${c.repeat(32)}.jpg`;
function addPhoto(localDate: string, pose: 'front' | 'side' | 'back', c: string) {
  mockFiles.add(NAME(c));
  db.insert(bodyPhotos).values({ localDate, pose, file: NAME(c) }).run();
}

let db: Db;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}

async function render(url = '/') {
  await renderRouter({ _layout: Root, index: ProgressScreen, 'body-photos': BodyPhotosRoute, 'body-capture': BodyCaptureRoute }, { initialUrl: url });
  // Photos live on the Body tab on the cover (UX deep dive #10)
  const chip = url === '/' ? screen.queryByTestId('progress-chip-body') : null;
  if (chip) await fireEvent.press(chip);
}

beforeEach(() => {
  setClock(() => at('08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
  resetWaterSettingsForTests();
  useAppConfig.setState({ bodyMeasurements: true });
  Storage.removeItemSync(PHOTOS_ON_KEY);
  mockFiles.clear();
});
afterEach(() => {
  resetAppConfig();
  setClock(null);
  setDbChangeSource(null);
});

it('off by default: the Body card offers it, and the setup sheet says where photos are kept before anything is on', async () => {
  await render();
  await fireEvent.press(await screen.findByTestId('body-photos-entry'));
  const sheet = await screen.findByTestId('body-photos-setup-panel');
  // At screen level, not inside the Body card (the #469 lesson)
  const inside = (node: { parent: unknown } | null, root: unknown): boolean => (node ? node === root || inside(node.parent as { parent: unknown } | null, root) : false);
  expect(inside(sheet as never, screen.getByTestId('body-card'))).toBe(false);
  for (const line of photoCopy.setupLines) expect(screen.getByText(line)).toBeTruthy();
  expect(photoCopy.setupLines.join(' ')).toMatch(/only on this phone/);
  expect(photoCopy.setupLines.join(' ')).toMatch(/not backed up/);
  expect(photoCopy.setupLines.join(' ')).toMatch(/deletes them when you sign out/);
  expect(Storage.getItemSync(PHOTOS_ON_KEY)).toBeNull();
  expect(sheet).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: photoCopy.turnOn }));
  await screen.findByText(photoCopy.empty);
  expect(Storage.getItemSync(PHOTOS_ON_KEY)).toBe('1');
});

it('the photos screen holds FLAG_SECURE, draws photos from the module folder only, and Delete all says the count', async () => {
  Storage.setItemSync(PHOTOS_ON_KEY, '1');
  addPhoto('2026-11-01', 'front', 'a');
  addPhoto('2026-11-28', 'front', 'b');
  addPhoto('2026-11-28', 'side', 'c');
  await render('/body-photos');
  await screen.findByTestId('body-photos-day-2026-11-28');
  expect(isScreenSecure()).toBe(true);
  const img = screen.getByTestId('body-photo-2');
  expect(img.props.source).toEqual({ uri: `file:///data/no_backup/body/${NAME('b')}` });
  await fireEvent.press(screen.getByRole('button', { name: photoCopy.deleteAll }));
  await screen.findByText('This deletes 3 photos from this phone. It can’t be undone.');
  await fireEvent.press(screen.getAllByRole('button', { name: photoCopy.deleteAll }).at(-1)!);
  await screen.findByText(photoCopy.empty);
  expect(mockFiles.size).toBe(0);
  expect(db.select().from(bodyPhotos).all()).toEqual([]);
});

it('readable day headings; Delete photo asks first; Turn off says the photos stay (QA 2 on #475)', async () => {
  Storage.setItemSync(PHOTOS_ON_KEY, '1');
  addPhoto('2026-11-28', 'front', 'a');
  addPhoto('2026-11-28', 'side', 'b');
  await render('/body-photos');
  expect(await screen.findByText('Nov 28, 2026')).toBeOnTheScreen();
  expect(screen.getByText(photoCopy.turnOffNote)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Front photo, Nov 28, 2026' }));
  await fireEvent.press(await screen.findByRole('button', { name: photoCopy.deleteOne }));
  // Asked first: nothing deleted yet
  expect(screen.getByTestId('body-photo-delete-confirm')).toBeOnTheScreen();
  expect(db.select().from(bodyPhotos).all()).toHaveLength(2);
  await fireEvent.press(screen.getByRole('button', { name: photoCopy.cancel }));
  expect(db.select().from(bodyPhotos).all()).toHaveLength(2);
  await fireEvent.press(screen.getByRole('button', { name: photoCopy.deleteOne }));
  await fireEvent.press(screen.getAllByRole('button', { name: photoCopy.deleteOne }).at(-1)!);
  await waitFor(() => expect(db.select().from(bodyPhotos).all().map((r) => r.pose)).toEqual(['side']));
  expect(mockFiles.has(NAME('a'))).toBe(false);
});

it('a row whose file was deleted at sign-out is dropped when the photos are shown', async () => {
  Storage.setItemSync(PHOTOS_ON_KEY, '1');
  addPhoto('2026-11-28', 'front', 'a');
  mockFiles.clear();
  await render('/body-photos');
  await screen.findByText(photoCopy.empty);
  expect(db.select().from(bodyPhotos).all()).toEqual([]);
});

it('the capture view holds FLAG_SECURE; without the native camera it says so and never opens the system camera', async () => {
  await render('/body-capture?pose=side');
  await screen.findByText(photoCopy.noCamera);
  expect(isScreenSecure()).toBe(true);
  expect(screen.getByText(photoCopy.poseHint.side)).toBeTruthy();
  expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  expect((ImagePicker as unknown as { launchCameraAsync?: unknown }).launchCameraAsync).toBeUndefined();
});

it('S2: BodyImage is the only way a photo is drawn; nothing in body/photos uses the system camera, sharing or saving', () => {
  const dir = path.join(__dirname, '../body/photos');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    if (f !== 'BodyImage.tsx' && f !== 'data.ts') expect({ f, photoUri: /photoUri\(/.test(text) }).toEqual({ f, photoUri: false });
    if (f !== 'BodyImage.tsx') expect({ f, image: /<Image\b/.test(text) }).toEqual({ f, image: false });
    expect({ f, banned: /launchCameraAsync|Share\b|MediaLibrary|saveToLibrary|console\./.test(text) }).toEqual({ f, banned: false });
  }
  // Outside body/photos, nobody else builds a body photo URI
  const users = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : users(path.join(d, e.name))) : /\.tsx?$/.test(e.name) && /photoUri\(/.test(fs.readFileSync(path.join(d, e.name), 'utf8')) ? [path.join(d, e.name)] : []));
  // + the user's own export, only with "Include progress photos" on (#1028): it copies the kept files into the export zip
  expect(users(path.join(__dirname, '../../..')).map((p) => path.relative(dir, p)).sort()).toEqual(['../../../export/phoneOnly/sources.ts', 'BodyImage.tsx', 'data.ts']);
});
