/**
 * Barcode follow-ups (#406): a calories-only product offers "Add the rest" into a prefilled new
 * food that keeps its barcode; About shows the OFF attribution; and a food's barcode and
 * dataSource go only to a server that has barcode lookups.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { act, render, screen as rnScreen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import BarcodeRoute from '@/app/foods/barcode/[code]';
import NewFood from '@/app/foods/new';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { flush, resetSyncRuntime } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { BARCODE_COPY } from '@/features/foods/barcode/copy';
import { DataSources } from '@/features/foods/barcode/DataSources';
import { addFood } from '@/features/foods/logic';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const CODE = '2000000000022';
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
  'foods/new': NewFood,
  'foods/barcode/[code]': BarcodeRoute,
};

// A product OFF has with calories only, as the server's OFF_FAKE answers 2000000000022
const CALORIES_ONLY = {
  found: true,
  barcode: CODE,
  name: 'Sparkling water, lemon',
  brand: 'Brand',
  servingSize: '330 ml',
  per100g: { kcal: 2, proteinG: null },
  perServing: { kcal: 7, proteinG: null },
  complete: false,
};

let api: jest.SpyInstance;
beforeEach(() => {
  setClock(() => Date.parse('2026-12-02T12:30:00-08:00'));
  resetSyncRuntime();
  resetAppConfig();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: 'America/Los_Angeles', units: 'imperial', theme: 'dark' } as unknown as Profile });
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
const ops = () => db.select().from(outbox).all();

describe('a calories-only product (QA 2 and the PM on #406)', () => {
  it('says what OFF has, and Add the rest opens a new food prefilled, which keeps its barcode', async () => {
    api.mockResolvedValueOnce(CALORIES_ONLY);
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    expect(await screen.findByTestId('barcode-message')).toHaveTextContent(BARCODE_COPY.onlyCalories);
    expect(screen.queryByText(BARCODE_COPY.notFound)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: BARCODE_COPY.addTheRest }));
    expect(await screen.findByLabelText('Name')).toHaveDisplayValue('Sparkling water, lemon');
    expect(screen.getByLabelText('Serving')).toHaveDisplayValue('330 ml');
    expect(screen.getByLabelText('Calories per serving, kcal')).toHaveDisplayValue('7');
    expect(screen.getByLabelText('Protein per serving, g')).toHaveDisplayValue('');

    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '0');
    await fireEvent.press(screen.getByRole('button', { name: 'Add food' }));
    await waitFor(() => expect(ops()).toHaveLength(1));
    expect(ops()[0]).toMatchObject({ entity: 'my_foods', op: 'create' });
    expect(ops()[0].payload).toMatchObject({ name: 'Sparkling water, lemon', kcalPerServing: 7, proteinPerServing: 0, source: 'label', barcode: CODE, dataSource: 'openfoodfacts' });
  });

  it('switched to "My own numbers", it saves with no barcode or dataSource (the server refuses them on manual; QA 2 on #412)', async () => {
    api.mockResolvedValueOnce(CALORIES_ONLY);
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    await fireEvent.press(await screen.findByRole('button', { name: BARCODE_COPY.addTheRest }));
    expect(await screen.findByLabelText('Name')).toHaveDisplayValue('Sparkling water, lemon');
    await fireEvent.press(screen.getByRole('radio', { name: 'My own numbers' }));
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '0');
    await fireEvent.press(screen.getByRole('button', { name: 'Add food' }));
    await waitFor(() => expect(ops()).toHaveLength(1));
    expect(ops()[0].payload).toMatchObject({ name: 'Sparkling water, lemon', source: 'manual' });
    expect(ops()[0].payload).not.toHaveProperty('barcode');
    expect(ops()[0].payload).not.toHaveProperty('dataSource');
  });

  it('the prefill is used once: the next new food starts blank', async () => {
    api.mockResolvedValueOnce(CALORIES_ONLY);
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    await fireEvent.press(await screen.findByRole('button', { name: BARCODE_COPY.addTheRest }));
    expect(await screen.findByLabelText('Name')).toHaveDisplayValue('Sparkling water, lemon');
    await renderRouter(routes, { initialUrl: '/foods/new' });
    expect(await screen.findByLabelText('Name')).toHaveDisplayValue('');
  });
});

describe('About › Data sources', () => {
  it('shows the linked attribution only where barcode lookups are', async () => {
    await render(
      <ThemeProvider>
        <DataSources />
      </ThemeProvider>,
    );
    expect(rnScreen.queryByTestId('data-sources')).toBeNull();
    await act(async () => {
      useAppConfig.setState({ barcodeLookup: true });
    });
    expect(rnScreen.getByRole('link', { name: BARCODE_COPY.offSite })).toBeOnTheScreen();
    expect(rnScreen.getByRole('link', { name: BARCODE_COPY.odblLink })).toBeOnTheScreen();
  });
});

describe('a food’s barcode on the wire', () => {
  const FOOD = { name: 'Oat bar', brand: null, servingSize: '40g', kcalPerServing: 160, proteinPerServing: 4, nutrients: null, source: 'label' as const, barcode: '4006381333931', dataSource: 'openfoodfacts' as const };
  const create = (server: ReturnType<typeof createFakeServer>) => server.requests.find((r) => r.method === 'POST' && r.path === '/api/my-foods');

  it('goes to a server that has barcode lookups', async () => {
    useAppConfig.setState({ barcodeLookup: true, myFoods: true });
    const server = createFakeServer();
    await addFood(db, FOOD);
    await flush(db, server.api);
    expect(create(server)?.body?.data).toMatchObject({ barcode: '4006381333931', dataSource: 'openfoodfacts' });
  });

  it('is left out for one that doesn’t (an older server refuses unknown keys)', async () => {
    useAppConfig.setState({ barcodeLookup: false, myFoods: true });
    const server = createFakeServer();
    await addFood(db, FOOD);
    await flush(db, server.api);
    expect(create(server)?.body?.data).toMatchObject({ name: 'Oat bar' });
    expect(create(server)?.body?.data).not.toHaveProperty('barcode');
    expect(create(server)?.body?.data).not.toHaveProperty('dataSource');
  });
});
