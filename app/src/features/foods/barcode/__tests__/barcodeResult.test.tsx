/** The scanned food's screen (#384 P9): log it, save it to My foods, or read the label instead. */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Linking, Text } from 'react-native';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';
import BarcodeRoute from '@/app/foods/barcode/[code]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { BARCODE_COPY, ODBL_URL } from '@/features/foods/barcode/copy';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// The first renderRouter loads (and, on CI's cold cache, transforms) expo-router's screens inside
// the test: about 7 s on the Node 26 job (#828), past Jest's 5 s. Warm, the whole file takes ~3 s.
jest.setTimeout(15_000);

const TZ = 'America/Los_Angeles';
const CODE = '4006381333931';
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
const routes = {
  _layout: Root,
  index: () => <Text>home</Text>,
  'foods/new': () => <Text testID="food-new">new food</Text>,
  'foods/barcode/[code]': BarcodeRoute,
};

const BAR = {
  found: true,
  barcode: CODE,
  name: 'Oat bar',
  brand: 'Brand',
  servingSize: '40g',
  per100g: { kcal: 400, proteinG: 10 },
  perServing: { kcal: 160, proteinG: 4, nutrients: { fatG: 6, carbsG: 24, sodiumMg: 80 } },
  complete: true,
  source: { name: 'Open Food Facts', licence: 'ODbL', url: `https://world.openfoodfacts.org/product/${CODE}` },
};

let api: jest.SpyInstance;
beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T12:30:00-08:00'));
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

async function open(answer: unknown) {
  if (answer instanceof Error) api.mockRejectedValueOnce(answer);
  else api.mockResolvedValueOnce(answer);
  await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
  await screen.findByTestId('barcode-result');
}
const ops = () => db.select().from(outbox).all();

it('shows the food per serving, with the attribution linked', async () => {
  await open({ data: BAR });
  expect(await screen.findByRole('header', { name: 'Oat bar' })).toBeOnTheScreen();
  expect(screen.getByText('A serving: 40g · 160 kcal · 4 g protein')).toBeOnTheScreen();
  expect(screen.queryByTestId('barcode-incomplete')).toBeNull();
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await fireEvent.press(screen.getByRole('link', { name: BARCODE_COPY.offLink }));
  await fireEvent.press(screen.getByRole('link', { name: BARCODE_COPY.odblLink }));
  expect(openUrl.mock.calls.map((c) => c[0])).toEqual([BAR.source.url, ODBL_URL]);
});

it('the product link only ever opens OFF over https, whatever the answer says (security on #406)', async () => {
  await open({ data: { ...BAR, source: { ...BAR.source, url: 'market://details?id=evil' } } });
  await screen.findByRole('header', { name: 'Oat bar' });
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await fireEvent.press(screen.getByRole('link', { name: BARCODE_COPY.offLink }));
  expect(openUrl).toHaveBeenCalledWith(`https://world.openfoodfacts.org/product/${CODE}`);
});

it('logs it at the servings chosen: one exact label row, in the meal for now', async () => {
  await open({ data: BAR });
  await fireEvent.press(await screen.findByRole('button', { name: BARCODE_COPY.more }));
  await waitFor(() => expect(screen.getByTestId('barcode-total')).toHaveTextContent('= 240 kcal · 6 g protein'));
  expect(screen.getByRole('radio', { name: 'Lunch' })).toBeChecked();
  await fireEvent.press(screen.getByRole('button', { name: BARCODE_COPY.logNow }));
  await waitFor(() => expect(ops()).toHaveLength(1));
  expect(ops()[0]).toMatchObject({ entity: 'meal_entries', op: 'create' });
  expect(ops()[0].payload).toMatchObject({
    slot: 'lunch',
    description: 'Oat bar',
    calories: 240,
    proteinG: 6,
    source: 'manual',
    items: [{ name: 'Oat bar', portion: '1.5 × 40g', calories: 240, proteinG: 6, fixed: 'label', quantity: 1.5, unit: 'serving', nutrients: { fatG: 9, carbsG: 36, sodiumMg: 120 } }],
  });
  expect(await screen.findByText('home')).toBeOnTheScreen();
});

it('saves it to My foods as a label food, the user’s own copy', async () => {
  await open({ data: BAR });
  await fireEvent.press(await screen.findByRole('button', { name: BARCODE_COPY.saveFood }));
  await waitFor(() => expect(ops()).toHaveLength(1));
  expect(ops()[0]).toMatchObject({ entity: 'my_foods', op: 'create' });
  expect(ops()[0].payload).toEqual({
    clientId: expect.any(String),
    name: 'Oat bar',
    brand: 'Brand',
    servingSize: '40g',
    kcalPerServing: 160,
    proteinPerServing: 4,
    nutrients: { fatG: 6, carbsG: 24, sodiumMg: 80 },
    source: 'label',
    barcode: CODE,
    dataSource: 'openfoodfacts',
  });
  expect(await screen.findByRole('button', { name: BARCODE_COPY.saved })).toBeDisabled();
});

it('says when the numbers are incomplete', async () => {
  await open({ data: { ...BAR, complete: false } });
  expect(await screen.findByTestId('barcode-incomplete')).toHaveTextContent(BARCODE_COPY.incomplete);
});

it('not found: read the label instead', async () => {
  await open({ data: { found: false, barcode: CODE } });
  expect(await screen.findByTestId('barcode-message')).toHaveTextContent(BARCODE_COPY.notFound);
  expect(screen.getByTestId('barcode-attribution')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: BARCODE_COPY.readLabel }));
  expect(await screen.findByTestId('food-new')).toBeOnTheScreen();
});

it('offline: needs a connection, and offers the label', async () => {
  await open(new ApiError('offline'));
  expect(await screen.findByTestId('barcode-message')).toHaveTextContent(BARCODE_COPY.offline);
  expect(screen.getByRole('button', { name: BARCODE_COPY.readLabel })).toBeOnTheScreen();
  expect(ops()).toHaveLength(0);
});
