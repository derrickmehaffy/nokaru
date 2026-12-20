/**
 * Food memory on a photo meal (docs/contracts/food-memory.md §4, §5): the preview's note shows under
 * its row with "Use estimate"; the save echoes an unchanged row's note as received, proof included;
 * any change to the row, or Use estimate, sends no note. Synthetic foods and a made-up proof only.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import MealPhotoRoute from '@/app/photo';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { withoutUnreadableNotes } from '@/features/photo/previewMemory';
import { saveReceiptMeal } from '@/features/photo/receipt';
import { resetSyncRuntime } from '@/data/sync';
import { estimateRow, itemsOf } from '@/features/photo/MealPhotoScreen';
import { MealItem } from '@nokaru/shared';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/meal.jpg', width: 4000, height: 3000 }] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/meal.jpg', width: 1000, height: 1000 }] })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/meal.jpg', width: 1568, height: 1176, base64: '/9j/2Q==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation(() => ({ exists: true, delete: jest.fn() })),
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);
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
function Home() {
  return null;
}
const routes = { _layout: Root, index: Home, photo: MealPhotoRoute };

const PROOF = 'A'.repeat(43);
const NOTE = { from: 'edit', date: '2026-11-20', estimate: { calories: 180, proteinG: 4 }, proof: PROOF };
// A generic example meal; the yogurt's numbers came from the user's own earlier edit
const MEAL = {
  kind: 'meal',
  items: [
    { name: 'Grilled chicken', portion: '1 breast', calories: 300, proteinG: 45 },
    { name: 'Greek yogurt cup', portion: '1 cup', calories: 150, proteinG: 15, memory: NOTE },
  ],
  calories: 450,
  proteinG: 60,
  confidence: 'medium',
  notes: null,
  adjustment: 1.2,
  rawCalories: 460,
  range: { low: 442, high: 690 },
};

let api: jest.SpyInstance;
beforeEach(() => {
  setClock(() => at('12:30'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  api = jest.spyOn(apiClient, 'apiFetch');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});


async function openAndRead(answer: unknown = { data: MEAL }) {
  api.mockResolvedValueOnce(answer);
  await renderRouter(routes, { initialUrl: '/photo' });
  await screen.findByTestId('meal-photo');
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  await screen.findByTestId('photo-total');
}

async function saveAndRead(): Promise<{ items: Record<string, unknown>[] }> {
  const append = jest.spyOn(FormData.prototype, 'append');
  api.mockImplementationOnce(async () => {
    const data = JSON.parse(append.mock.calls.find(([k]) => k === 'data')![1] as unknown as string);
    return { data: { ...data, documentId: 'doc1', updatedAt: '2026-11-28T20:31:00.000Z', deletedAt: null, estimateStatus: 'done', estimateError: null, hasPhoto: true } };
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  return JSON.parse(append.mock.calls.find(([k]) => k === 'data')![1] as unknown as string);
}

it('shows the note under its row and echoes it on save, proof included', async () => {
  await openAndRead();
  expect(screen.getByTestId('photo-memory-1')).toHaveTextContent('Using your numbers from Nov 20', { exact: false });
  expect(screen.getByTestId('photo-memory-1-use')).toHaveTextContent('Use estimate');
  expect(screen.queryByTestId('photo-memory-0')).toBeNull();
  const sent = await saveAndRead();
  expect(sent.items[1]).toEqual({ name: 'Greek yogurt cup', portion: '1 cup', calories: 150, proteinG: 15, memory: NOTE });
  expect(sent.items[0]).not.toHaveProperty('memory');
});

it('Use estimate: the model’s numbers, no note; a changed row sends no note either', async () => {
  await openAndRead();
  await fireEvent.press(screen.getByTestId('photo-memory-1-use'));
  expect(screen.queryByTestId('photo-memory-1')).toBeNull();
  expect(screen.getByTestId('photo-total')).toHaveTextContent('480 kcal');
  const sent = await saveAndRead();
  expect(sent.items[1]).toEqual({ name: 'Greek yogurt cup', portion: '1 cup', calories: 180, proteinG: 4 });
});

it('a hand edit of the row drops its note', async () => {
  await openAndRead();
  await fireEvent.changeText(screen.getByLabelText('Greek yogurt cup, calories'), '160');
  expect(screen.queryByTestId('photo-memory-1')).toBeNull();
  const sent = await saveAndRead();
  expect(sent.items[1]).not.toHaveProperty('memory');
});

describe('reading the preview’s notes', () => {
  // The preview's rows parse with the shared MealItem (food-memory.md §4): the note and its proof
  const row = { name: 'Greek yogurt cup', portion: '1 cup', calories: 150, proteinG: 15 };
  it('keeps the note and its proof; a malformed note fails the shared schema', () => {
    expect(MealItem.parse({ ...row, memory: NOTE }).memory).toEqual(NOTE);
    for (const bad of [{ ...NOTE, extra: 1 }, { ...NOTE, date: '2026-02-30' }, { ...NOTE, from: 'model' }, { ...NOTE, proof: 'short' }, { ...NOTE, estimate: { calories: -1, proteinG: 0 } }]) {
      expect(MealItem.safeParse({ ...row, memory: bad }).success).toBe(false);
    }
  });

  it('a row keeps its note through itemsOf, and estimateRow swaps in the estimate', () => {
    const row = { name: 'Greek yogurt cup', portion: '1 cup', kcal: '150', protein: '15', memory: NOTE as never };
    const out = itemsOf([row]);
    expect(out.ok && out.items[0]).toMatchObject({ memory: NOTE });
    expect(estimateRow(row)).toEqual({ name: 'Greek yogurt cup', portion: '1 cup', kcal: '180', protein: '4' });
  });
});

it('a receipt meal echoes an unchanged row’s note on its create, proof included', async () => {
  const clientId = await saveReceiptMeal(db, {
    description: 'Example cafe',
    items: [
      { name: 'Greek yogurt cup', portion: '1 cup', calories: 150, proteinG: 15, memory: NOTE as never },
      { name: 'Coffee', portion: '1 cup', calories: 5, proteinG: 0 },
    ],
    slot: 'breakfast',
    tz: TZ,
    at: at('08:00'),
  });
  const op = db.select().from(outbox).all().find((o) => o.clientId === clientId)!;
  const items = (op.payload as { items: Record<string, unknown>[] }).items;
  expect(items[0]).toMatchObject({ memory: NOTE });
  expect(items[1]).not.toHaveProperty('memory');
});

describe('a note this build can’t read (PM, 2026-12-18)', () => {
  it('drops just that note: the photo still reads, with the estimate and no note on that row', async () => {
    const widened = { ...NOTE, from: 'a-newer-source', extra: { kind: 'later' } };
    await openAndRead({ data: { ...MEAL, items: [MEAL.items[0], { ...MEAL.items[1], memory: widened }] } });
    expect(screen.getByTestId('photo-total')).toHaveTextContent('450 kcal');
    expect(screen.queryByTestId('photo-memory-1')).toBeNull();
    const sent = await saveAndRead();
    expect(sent.items[1]).not.toHaveProperty('memory');
  });

  it('keeps a readable note, and leaves an answer of any other shape for the parse to judge', () => {
    const raw = { data: { items: [{ name: 'a', memory: NOTE }, { name: 'b', memory: { bad: 1 } }, { name: 'c' }] } };
    expect(withoutUnreadableNotes(raw)).toEqual({ data: { items: [{ name: 'a', memory: NOTE }, { name: 'b' }, { name: 'c' }] } });
    expect(withoutUnreadableNotes({ data: { kind: 'unknown' } })).toEqual({ data: { kind: 'unknown' } });
    expect(withoutUnreadableNotes(null)).toBeNull();
  });
});
