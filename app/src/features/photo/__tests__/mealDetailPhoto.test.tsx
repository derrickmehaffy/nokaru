/** A photo meal's detail (camera contract): its thumbnail and the "+20 %" note. */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import * as SecureStore from 'expo-secure-store';
import type { Profile } from '@nokaru/shared';

import { AUTH_TOKEN_KEY, authorizedImage } from '@/api/client';
import MealRoute from '@/app/meal/[clientId]';
import { setClock } from '@/data/clock';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);
let db: Db;
let server: FakeServer;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: () => null, 'meal/[clientId]': MealRoute };

async function photoMeal(patch: Record<string, unknown> = {}) {
  const clientId = globalThis.crypto.randomUUID();
  const doc = server.seed('meal-entries', {
    clientId,
    eatenAt: new Date(at('12:30')).toISOString(),
    localDate: '2026-11-28',
    slot: 'lunch',
    description: 'Grilled chicken, Rice',
    items: [
      { name: 'Grilled chicken', portion: '150 g', calories: 300, proteinG: 46 },
      { name: 'Rice', portion: '1 cup', calories: 252, proteinG: 4.3 },
    ],
    calories: 552,
    proteinG: 50.3,
    source: 'photo',
    estimateStatus: 'done',
    hasPhoto: true,
    estimateAdjustment: 1.2,
    ...patch,
  });
  await act(async () => {
    await syncAll(db, server.api);
  });
  await renderRouter(routes, { initialUrl: `/meal/${clientId}` });
  await screen.findByTestId('meal-detail');
  return doc.documentId as string;
}

beforeEach(async () => {
  setClock(() => at('13:00'));
  resetAppConfig();
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  server = createFakeServer();
  useProfile.setState({ profile: { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  await SecureStore.setItemAsync(AUTH_TOKEN_KEY, 'tok-1');
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

const jpegResponse = (bytes: number[], type = 'image/jpeg', status = 200) =>
  ({ ok: status === 200, status, headers: { get: () => type }, arrayBuffer: async () => new Uint8Array(bytes).buffer }) as unknown as Response;

it('shows its photo, fetched into memory from the owner-only endpoint with the Bearer token (no disk cache)', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(jpegResponse([0xff, 0xd8, 0xff, 0xd9]));
  const documentId = await photoMeal();
  const photo = await screen.findByTestId('meal-thumbnail');
  expect(photo.props.source).toEqual({ uri: 'data:image/jpeg;base64,/9j/2Q==' });
  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url)).toMatch(new RegExp(`/api/meal-entries/${documentId}/photo$`));
  expect(init).toMatchObject({ headers: { Authorization: 'Bearer tok-1', 'Cache-Control': 'no-store' }, cache: 'no-store', credentials: 'omit' });
  fetchMock.mockRestore();
});

it.each([
  ['a 404', jpegResponse([], 'application/json', 404)],
  ['not a JPEG', jpegResponse([1, 2, 3], 'text/html')],
  ['an answer from a moved URL', { ...jpegResponse([0xff, 0xd8]), url: 'https://elsewhere.example/x.jpg' } as unknown as Response],
])('%s shows no photo', async (_name, res) => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(res);
  await photoMeal();
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await act(async () => undefined);
  expect(screen.queryByTestId('meal-thumbnail')).toBeNull();
  fetchMock.mockRestore();
});

it('offline (a failed fetch) shows no photo', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
  await photoMeal();
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await act(async () => undefined);
  expect(screen.queryByTestId('meal-thumbnail')).toBeNull();
  fetchMock.mockRestore();
});

it('no photo kept: no thumbnail, and no request for one', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  await photoMeal({ hasPhoto: false });
  await act(async () => undefined);
  expect(screen.queryByTestId('meal-thumbnail')).toBeNull();
  expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/photo'))).toEqual([]);
  fetchMock.mockRestore();
});

it('"adjusted +20 %" while the numbers are the estimate\'s own; gone once a number is edited', async () => {
  await photoMeal();
  expect(screen.getByRole('header', { name: 'Estimate' })).toBeOnTheScreen();
  expect(screen.getByTestId('meal-adjustment')).toHaveTextContent('Photo estimates run low · adjusted +20 %');
  await fireEvent.changeText(screen.getByLabelText('Rice, calories'), '200');
  expect(screen.queryByTestId('meal-adjustment')).toBeNull();
});

it('no adjustment stored (an edited or older meal): no note', async () => {
  await photoMeal({ estimateAdjustment: null });
  await waitFor(() => expect(screen.getByRole('header', { name: 'Estimate' })).toBeOnTheScreen());
  expect(screen.queryByTestId('meal-adjustment')).toBeNull();
});

it('authorizedImage: no token, no source', async () => {
  await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
  await expect(authorizedImage('/api/meal-entries/x/photo')).resolves.toBeNull();
});

// Receipt photos (photo.md): `source: photo` with `photoKind: receipt`, pulled once the server
// announces `receiptPhoto`
it('a meal from a receipt says so, as an estimate, with no photo', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await photoMeal({ photoKind: 'receipt', hasPhoto: false, estimateAdjustment: null });
  expect(await screen.findByText('From a receipt')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Estimate' })).toBeOnTheScreen();
  expect(screen.queryByTestId('meal-thumbnail')).toBeNull();
});
