/**
 * The capture view with a stand-in camera (P10 PR B, QA 1 on #475): the still's size goes to
 * savePhoto (so camera photos are resized like picked ones), and a phone without a front camera
 * stays on the back one instead of losing the view.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { lbToKg, type Profile } from '@nokaru/shared';

import BodyCaptureRoute from '@/app/body-capture';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { savePhoto } from '@/features/progress/body/photos/data';
import { photoCopy } from '@/features/progress/body/photos/copy';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockShot = { uri: 'file:///cache/body-capture/a.jpg', width: 3000, height: 4000 };
const mockFacing: string[] = [];
jest.mock('../../../../modules/nokaru-body-camera', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  function StandInCamera({ facing, onCameraError }: { facing?: string; onCameraError?: (e: unknown) => void }, ref: React.Ref<unknown>) {
    React.useImperativeHandle(ref, () => ({ takePhoto: async () => mockShot }));
    React.useEffect(() => {
      mockFacing.push(facing ?? 'back');
      if (facing === 'front') onCameraError?.({ nativeEvent: { error: 'no_camera' } });
      // eslint-disable-next-line react-hooks/exhaustive-deps -- once per lens change, as the native view reports
    }, [facing]);
    return <View testID="camera-view" />;
  }
  const Camera = React.forwardRef(StandInCamera);
  return {
    __esModule: true,
    default: { photosUri: () => 'file:///nb/body', keep: jest.fn(), remove: jest.fn(), names: () => [], clear: jest.fn() },
    BodyCameraView: Camera,
  };
});
jest.mock('../../../../modules/nokaru-flag-secure', () => ({ __esModule: true, default: { setSecure: jest.fn() } }));
jest.mock('expo-image-picker', () => ({ requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })) }));
jest.mock('@/features/progress/body/photos/data', () => ({
  ...jest.requireActual<object>('@/features/progress/body/photos/data'),
  savePhoto: jest.fn(async () => true),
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

// The fictional sample user (constraints.md), started at 220.4 lb on Nov 21.
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(225),
  goalWeightKg: lbToKg(182),
  startDate: '2026-07-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};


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

beforeEach(() => {
  setClock(() => at('08:00'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  setDims({ width: 360, fontScale: 1 });
  mockFacing.length = 0;
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it("the shutter hands the still's size to savePhoto, so it's resized", async () => {
  await renderRouter({ _layout: Root, 'body-capture': BodyCaptureRoute }, { initialUrl: '/body-capture?pose=front' });
  await screen.findByTestId('camera-view');
  await fireEvent.press(screen.getByRole('button', { name: photoCopy.shutter }));
  await waitFor(() => expect(savePhoto).toHaveBeenCalledWith(expect.anything(), mockShot, '2026-11-28', 'front'));
});

it('no front camera: back on the back camera, the view kept, Switch camera off, and it says why', async () => {
  await renderRouter({ _layout: Root, 'body-capture': BodyCaptureRoute }, { initialUrl: '/body-capture' });
  await screen.findByTestId('camera-view');
  await fireEvent.press(screen.getByRole('button', { name: photoCopy.flip }));
  expect(await screen.findByText(photoCopy.noFront)).toBeOnTheScreen();
  expect(mockFacing).toEqual(['back', 'front', 'back']);
  expect(screen.getByTestId('camera-view')).toBeOnTheScreen();
  expect(screen.queryByText(photoCopy.noCamera)).toBeNull();
  expect(screen.getByRole('button', { name: photoCopy.flip })).toBeDisabled();
});
