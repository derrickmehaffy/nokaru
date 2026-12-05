/**
 * A meal from a receipt (owner request, 1.5): the Food | Receipt choice behind `receiptPhoto`, the
 * review, a save with the numbers only (no image), and "not a receipt". The API is mocked against
 * the PROVISIONAL answer shape in receipt.ts: no model call.
 */
import { Stack, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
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
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  return <Text testID="home">{`focus=${focus ?? ''}`}</Text>;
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
  range: { low: 592, high: 925 },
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
  expect(screen.getByTestId('photo-range')).toHaveTextContent('Likely 592–925 kcal');
  expect(screen.queryByTestId('photo-adjustment')).toBeNull();
  expect(api.mock.calls[0][0]).toBe('/api/estimate/photo');
  expect(fields()).toMatchObject({ mode: 'receipt', note: 'removed the onions and mayo' });
  // No photo on the review: nothing of the receipt is shown or kept
  expect(screen.queryByTestId('meal-photo-preview')).toBeNull();

  // The place is editable (security on #364): it names the meal
  expect(screen.getByLabelText('Place, optional')).toHaveDisplayValue('Sandwich shop');
  await fireEvent.changeText(screen.getByLabelText('Place, optional'), 'Sub shop');
  await fireEvent.changeText(screen.getByLabelText('Chips, calories'), '160');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
  // One call only: the read. The save goes through the outbox, with no image
  expect(api).toHaveBeenCalledTimes(1);
  const row = db.select().from(outbox).get()!;
  expect(row.entity).toBe('meal_entries');
  expect(row.payload).toMatchObject({
    slot: 'lunch',
    calories: 680,
    proteinG: 36,
    description: 'Sub shop: Turkey sub, no onions, no mayo, Chips',
    source: 'photo',
    photoKind: 'receipt',
  });
  expect(JSON.stringify(row.payload)).not.toMatch(/photoFile|jpeg|image/i);
});

it('says when the photo is not a receipt, and reads the same photo as food on request', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  api.mockResolvedValueOnce({ data: { kind: 'unknown', reason: 'A plate of food', wanted: 'receipt' } });
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(RECEIPT_COPY.notReceipt);
  expect(screen.getByRole('button', { name: RECEIPT_COPY.typeInstead })).toBeOnTheScreen();

  api.mockResolvedValueOnce({ data: { kind: 'meal', items: RECEIPT.items, calories: 740, proteinG: 36, confidence: 'medium', notes: null } });
  await fireEvent.press(screen.getByRole('button', { name: RECEIPT_COPY.tryAsFood }));
  expect(await screen.findByTestId('photo-total')).toHaveTextContent('740 kcal');
  expect(screen.getByText('Meal from a photo')).toBeOnTheScreen();
  expect(screen.getByTestId('meal-photo-preview')).toBeOnTheScreen();
  expect(append.mock.calls.filter(([k]) => k === 'mode').map(([, v]) => v)).toEqual(['receipt', 'meal']);
});

it('a meal answer to a receipt read is "not a receipt" too, even with items (QA 2 on #398)', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  api.mockResolvedValueOnce({ data: { kind: 'meal', items: RECEIPT.items, calories: 740, proteinG: 36, confidence: 'medium', notes: null } });
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(RECEIPT_COPY.notReceipt);
  expect(screen.queryByTestId('photo-total')).toBeNull();
  expect(screen.getByRole('button', { name: RECEIPT_COPY.tryAsFood })).toBeOnTheScreen();
});

it('offline, a receipt is not read or queued: nothing of it is kept', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  useNetwork.setState({ online: false });
  await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(RECEIPT_COPY.offline);
  // Said once: the hint under the buttons doesn't repeat it (QA 2's nit on #398)
  expect(screen.getAllByText(RECEIPT_COPY.offline)).toHaveLength(1);
  expect(api).not.toHaveBeenCalled();
  // Typed entry instead (photo.md): Today, with the log box focused
  expect(screen.getByRole('button', { name: RECEIPT_COPY.typeInstead })).toBeOnTheScreen();
  expect(db.select().from(outbox).all()).toHaveLength(0);
});

describe('receipt helpers', () => {
  it('describes the meal by the place and items, else the items (never the note)', () => {
    const items = RECEIPT.items;
    expect(receiptDescription(' Sandwich shop ', items)).toBe('Sandwich shop: Turkey sub, no onions, no mayo, Chips');
    expect(receiptDescription('', items)).toBe('Turkey sub, no onions, no mayo, Chips');
    expect(receiptDescription(null, items)).toBe('Turkey sub, no onions, no mayo, Chips');
  });

  it('knows a receipt meal by photoKind only', () => {
    expect(isFromReceipt({ photoKind: 'receipt' })).toBe(true);
    expect(isFromReceipt({ photoKind: null })).toBe(false);
    expect(isFromReceipt({})).toBe(false);
  });
});
