/**
 * A meal photo queued offline (camera contract, "Offline, or no preview"): kept as a file, sent as
 * a multipart photo create when the flush runs, estimated by the server. No model call: the
 * fake server estimates.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';
import MealPhotoRoute from '@/app/photo';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { wipeTables } from '@/data/localTables';
import { enqueue, listOps } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { writeQueuedPhoto } from '@/data/photoFiles';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { QUEUED_DESCRIPTION, queueMealPhoto } from '@/features/photo/mealPhoto';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

// An in-memory file system: uri → bytes
const mockFiles = new Map<string, Uint8Array>();
jest.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    constructor(parent: { uri: string } | string, name?: string) {
      const base = typeof parent === 'string' ? parent : parent.uri;
      this.uri = name ? `${base.replace(/\/?$/, '/')}${name}/` : base;
    }
    get exists() {
      return [...mockFiles.keys()].some((k) => k.startsWith(this.uri));
    }
    create() {}
    list() {
      return [...mockFiles.keys()].filter((k) => k.startsWith(this.uri)).map((k) => new File(k));
    }
  }
  class File {
    uri: string;
    constructor(parent: { uri: string } | string, name?: string) {
      this.uri = name ? `${(typeof parent === 'string' ? parent : parent.uri).replace(/\/?$/, '/')}${name}` : (parent as string);
    }
    get name() {
      return this.uri.split('/').pop() ?? '';
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    write(bytes: Uint8Array) {
      mockFiles.set(this.uri, bytes);
    }
    bytesSync() {
      return mockFiles.get(this.uri)!;
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { document: { uri: 'file:///doc/' }, cache: { uri: 'file:///cache/' } } };
});
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/meal.jpg', width: 4000, height: 3000 }] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/meal.jpg', width: 1000, height: 1000 }] })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/meal.jpg', width: 1568, height: 1176, base64: '/9j/2Q==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
let db: Db;
let server: FakeServer;

const meal = (note = '') => ({ eatenAt: new Date(at('12:30')).toISOString(), localDate: '2026-11-28', slot: 'lunch', note });
const row = (id: string) => db.select().from(mealEntries).where(eq(mealEntries.clientId, id)).get();

beforeEach(() => {
  setClock(() => at('12:30'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  server = createFakeServer();
  mockFiles.clear();
  useProfile.setState({ profile: { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

describe('queue and send', () => {
  it('kept with its photo, then sent as a photo create; the server estimates; the photo is deleted', async () => {
    const id = await queueMealPhoto(db, JPEG, meal('half of it'));
    expect(row(id)).toMatchObject({ calories: null, source: 'photo', description: 'half of it', slot: 'lunch' });
    const [op] = listOps(db);
    expect(op.payload).toMatchObject({ calories: null, photoFile: `file:///doc/meal-photos/${id}.jpg` });
    expect(mockFiles.get(`file:///doc/meal-photos/${id}.jpg`)).toEqual(JPEG);

    await syncAll(db, server.api);
    const sent = server.requests.find((r) => r.path === '/api/meal-entries/photo')!;
    expect(sent.photo).toEqual({ mode: 'meal', image: true });
    // The local path never reaches the server
    expect(sent.body?.data).not.toHaveProperty('photoFile');
    expect(sent.body?.data).toMatchObject({ clientId: id, calories: null, source: 'photo', description: 'half of it' });
    expect(row(id)).toMatchObject({ calories: 480, documentId: expect.any(String) });
    expect(server.rows('meal-entries')[0]).toMatchObject({ hasPhoto: true });
    expect(listOps(db)).toEqual([]);
    expect(mockFiles.size).toBe(0);
    expect(server.violations).toEqual([]);
  });

  it('no note: a plain description until the estimate names it', async () => {
    const id = await queueMealPhoto(db, JPEG, meal());
    expect(row(id)?.description).toBe(QUEUED_DESCRIPTION);
  });

  it('offline: stays queued with its photo, and goes once the server is reachable', async () => {
    const id = await queueMealPhoto(db, JPEG, meal());
    server.offline = true;
    await syncAll(db, server.api);
    expect(listOps(db)).toHaveLength(1);
    expect(mockFiles.size).toBe(1);
    server.offline = false;
    resetSyncRuntime(); // no backoff wait in the test
    await syncAll(db, server.api);
    expect(row(id)).toMatchObject({ calories: 480 });
    expect(mockFiles.size).toBe(0);
  });

  it('a photo gone missing sends the meal as typed (estimated from its description)', async () => {
    const id = await queueMealPhoto(db, JPEG, meal('chicken and rice'));
    mockFiles.clear();
    await syncAll(db, server.api);
    expect(server.requests.some((r) => r.path === '/api/meal-entries/photo')).toBe(false);
    const json = server.requests.find((r) => r.method === 'POST' && r.path === '/api/meal-entries')!;
    expect(json.body?.data).not.toHaveProperty('photoFile');
    expect(row(id)).toMatchObject({ calories: 480 });
  });

  it('a retry the server already has (409) settles by clientId; the photo is swept on the next flush', async () => {
    const id = await queueMealPhoto(db, JPEG, meal());
    // An earlier send landed, but its answer was lost
    server.seed('meal-entries', { clientId: id, eatenAt: meal().eatenAt, localDate: '2026-11-28', slot: 'lunch', description: QUEUED_DESCRIPTION, calories: 480, proteinG: 32, source: 'photo' });
    await syncAll(db, server.api);
    expect(listOps(db)).toEqual([]);
    expect(row(id)).toMatchObject({ calories: 480, documentId: expect.any(String) });
    await syncAll(db, server.api);
    expect(mockFiles.size).toBe(0);
  });

  it("a payload's path is never trusted: only meal-photos/<clientId>.jpg is read or deleted (security on #312)", async () => {
    const outside = 'file:///doc/secret.jpg';
    mockFiles.set(outside, new Uint8Array([1, 2, 3]));
    const id = globalThis.crypto.randomUUID();
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: id,
      op: 'create',
      payload: { eatenAt: meal().eatenAt, localDate: '2026-11-28', slot: 'lunch', description: 'Soup', calories: null, proteinG: null, source: 'photo', photoFile: 'file:///doc/meal-photos/../secret.jpg' },
    });
    await syncAll(db, server.api);
    // Its own photo doesn't exist: sent as a typed meal; the file the path points at is untouched
    expect(server.requests.some((r) => r.path === '/api/meal-entries/photo')).toBe(false);
    expect(mockFiles.get(outside)).toEqual(new Uint8Array([1, 2, 3]));
    expect(row(id)).toMatchObject({ calories: 480 });
  });

  it.each([
    [false, { name: 'Granola bar', portion: '1 × 1 bar (40 g)', calories: 190, proteinG: 10, quantity: 1, unit: 'serving', fixed: 'label' }],
    [true, { name: 'Granola bar', portion: '1 × 1 bar (40 g)', calories: 190, proteinG: 10, quantity: 1, unit: 'serving', fixed: 'label', food: 'food-1', nutrients: { fatG: 7 } }],
  ])("a photo create's data is a push's (myFoods %s): never perServing; food and nutrients only with myFoods (#319)", async (myFoods, sentItem) => {
    useAppConfig.setState({ myFoods });
    const id = globalThis.crypto.randomUUID();
    writeQueuedPhoto(id, JPEG);
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: id,
      op: 'create',
      payload: {
        eatenAt: meal().eatenAt,
        localDate: '2026-11-28',
        slot: 'lunch',
        description: 'Granola bar',
        items: [
          {
            name: 'Granola bar',
            portion: '1 × 1 bar (40 g)',
            calories: 190,
            proteinG: 10,
            quantity: 1,
            unit: 'serving',
            fixed: 'label',
            food: 'food-1',
            nutrients: { fatG: 7 },
            perServing: { kcal: 190, proteinG: 10, nutrients: { fatG: 7 } },
          },
        ],
        calories: 190,
        proteinG: 10,
        source: 'photo',
        photoFile: `file:///doc/meal-photos/${id}.jpg`,
      },
    });
    await syncAll(db, server.api);
    const sent = server.requests.find((r) => r.path === '/api/meal-entries/photo')!;
    expect(sent.body?.data.items).toEqual([sentItem]);
    useAppConfig.setState({ myFoods: false });
  });

  it('a wipe (sign-out, server switch) deletes queued photos with the outbox', async () => {
    await queueMealPhoto(db, JPEG, meal());
    wipeTables(db, { includeOutbox: true });
    expect(mockFiles.size).toBe(0);
  });
});

describe('the screen', () => {
  function Root() {
    return (
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    );
  }
  const Home = () => null;
  const routes = { _layout: Root, index: Home, photo: MealPhotoRoute };

  it('offline: the photo is saved at once to be estimated later, with no review and no read', async () => {
    const read = jest.spyOn(apiClient, 'apiFetch');
    useNetwork.setState({ online: false });
    await renderRouter(routes, { initialUrl: '/photo' });
    await screen.findByTestId('meal-photo');
    expect(screen.getByText(/You're offline\. The photo is saved now and estimated when you're back online/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Note for the photo, optional'), 'two tacos');
    await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
    await waitFor(() => expect(screen.queryByTestId('meal-photo')).toBeNull());
    expect(read).not.toHaveBeenCalled();
    expect(db.select().from(mealEntries).all()).toEqual([expect.objectContaining({ description: 'two tacos', calories: null, source: 'photo' })]);
    expect(mockFiles.size).toBe(1);
  });

  it("online but the read can't reach the server: offers to save it for later", async () => {
    jest.spyOn(apiClient, 'apiFetch').mockRejectedValueOnce(new ApiError('offline'));
    await renderRouter(routes, { initialUrl: '/photo' });
    await screen.findByTestId('meal-photo');
    await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
    expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(/Couldn't reach the server/);
    await fireEvent.press(screen.getByRole('button', { name: 'Save it, estimate later' }));
    await waitFor(() => expect(screen.queryByTestId('meal-photo')).toBeNull());
    expect(db.select().from(mealEntries).all()).toEqual([expect.objectContaining({ calories: null, source: 'photo' })]);
  });

  it('another refusal (the daily limit) offers no save-for-later', async () => {
    jest.spyOn(apiClient, 'apiFetch').mockRejectedValueOnce(new ApiError('server', { status: 429, body: { error: { details: { code: 'daily_limit' } } } }));
    await renderRouter(routes, { initialUrl: '/photo' });
    await screen.findByTestId('meal-photo');
    await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
    expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(/used up/);
    expect(screen.queryByRole('button', { name: 'Save it, estimate later' })).toBeNull();
  });
});
