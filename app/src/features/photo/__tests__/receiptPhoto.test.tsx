/**
 * A meal from a receipt (owner request, 1.5): the Food | Receipt choice behind `receiptPhoto`, the
 * review, a save with the numbers only (no image), and "not a receipt". The API is mocked against
 * the PROVISIONAL answer shape in receipt.ts: no model call.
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
import { resetSyncRuntime } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { isFromReceipt, RECEIPT_COPY, receiptDescription } from '@/features/photo/receipt';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/r.jpg', width: 3000, height: 4000 }] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/r.jpg', width: 1000, height: 1000 }] })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/r.jpg', width: 1176, height: 1568, base64: '/9j/2Q==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation(() => ({ exists: true, delete: jest.fn(), write: jest.fn() })),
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

// A generic sandwich-shop receipt as the fake reader would answer, the note applied
const RECEIPT = {
  kind: 'receipt',
  items: [
    { name: 'Turkey sub, no onions, no mayo', portion: '1 sandwich (8 in)', calories: 520, proteinG: 33 },
    { name: 'Chips', portion: '1 bag', calories: 220, proteinG: 3 },
  ],
  calories: 740,
  proteinG: 36,
  confidence: 'medium',
  notes: null,
  place: 'Sandwich shop',
};

let api: jest.SpyInstance;
let append: jest.SpyInstance;
const fields = () => Object.fromEntries(append.mock.calls.filter(([k]) => k !== 'image').map(([k, v]) => [k, v]));

beforeEach(() => {
  setClock(() => at('12:30'));
  resetSyncRuntime();
  resetAppConfig();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  api = jest.spyOn(apiClient, 'apiFetch');
  append = jest.spyOn(FormData.prototype, 'append');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

async function open() {
  await renderRouter(routes, { initialUrl: '/photo' });
  await screen.findByTestId('meal-photo');
}

it('offers no Receipt choice unless the server reads receipts', async () => {
  await open();
  expect(screen.queryByRole('radio', { name: 'Receipt' })).toBeNull();
  expect(screen.getByLabelText('Note for the photo, optional')).toBeOnTheScreen();
});

it('reads a receipt with the note, reviews it without the photo, and saves the numbers only', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await open();
  expect(screen.getByRole('radio', { name: 'Food' })).toBeChecked();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Receipt' })).toBeChecked());
  expect(screen.getByText(RECEIPT_COPY.title)).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Changes to the order, optional'), 'removed the onions and mayo');

  api.mockResolvedValueOnce({ data: RECEIPT });
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('photo-total')).toHaveTextContent('740 kcal');
  expect(api.mock.calls[0][0]).toBe('/api/estimate/photo');
  expect(fields()).toMatchObject({ mode: 'receipt', note: 'removed the onions and mayo' });
  // No photo on the review: nothing of the receipt is shown or kept
  expect(screen.queryByTestId('meal-photo-preview')).toBeNull();

  await fireEvent.changeText(screen.getByLabelText('Chips, calories'), '160');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
  // One call only: the read. The save goes through the outbox, with no image
  expect(api).toHaveBeenCalledTimes(1);
  const row = db.select().from(outbox).get()!;
  expect(row.entity).toBe('meal_entries');
  expect(row.payload).toMatchObject({ slot: 'lunch', calories: 680, proteinG: 36, description: 'removed the onions and mayo' });
  expect(JSON.stringify(row.payload)).not.toMatch(/photoFile|jpeg|image/i);
});

it('says when the photo is not a receipt, and reads the same photo as food on request', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  api.mockResolvedValueOnce({ data: { kind: 'unknown', reason: 'A plate of food' } });
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(RECEIPT_COPY.notReceipt);

  api.mockResolvedValueOnce({ data: { kind: 'meal', items: RECEIPT.items, calories: 740, proteinG: 36, confidence: 'medium', notes: null } });
  await fireEvent.press(screen.getByRole('button', { name: RECEIPT_COPY.tryAsFood }));
  expect(await screen.findByTestId('photo-total')).toHaveTextContent('740 kcal');
  expect(screen.getByText('Meal from a photo')).toBeOnTheScreen();
  expect(screen.getByTestId('meal-photo-preview')).toBeOnTheScreen();
  expect(append.mock.calls.filter(([k]) => k === 'mode').map(([, v]) => v)).toEqual(['receipt', 'meal']);
});

it('a server "not_a_receipt" reads the same as an unknown kind', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  api.mockRejectedValueOnce(new apiClient.ApiError('server', { status: 422, body: { error: { details: { code: 'not_a_receipt' } } } }));
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(RECEIPT_COPY.notReceipt);
  expect(screen.getByRole('button', { name: RECEIPT_COPY.tryAsFood })).toBeOnTheScreen();
});

it('offline, a receipt is not read or queued: nothing of it is kept', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  useNetwork.setState({ online: false });
  await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(RECEIPT_COPY.offline);
  expect(api).not.toHaveBeenCalled();
  expect(db.select().from(outbox).all()).toHaveLength(0);
});

describe('receipt helpers', () => {
  it('describes the meal by the note, else the place and items', () => {
    const items = RECEIPT.items;
    expect(receiptDescription('  no mayo ', 'Sandwich shop', items)).toBe('no mayo');
    expect(receiptDescription('', 'Sandwich shop', items)).toBe('Sandwich shop: Turkey sub, no onions, no mayo, Chips');
    expect(receiptDescription('', null, items)).toBe('Turkey sub, no onions, no mayo, Chips');
  });

  it('knows a receipt meal by either candidate mark', () => {
    expect(isFromReceipt({ source: 'photo', photoKind: 'receipt' })).toBe(true);
    expect(isFromReceipt({ source: 'receipt' })).toBe(true);
    expect(isFromReceipt({ source: 'photo' })).toBe(false);
  });
});
