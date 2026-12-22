/**
 * Add a food from package photos after a barcode miss (package-photos.md, #952): the read and its
 * draft, the lookup's own-foods check, and the flow from a miss to a saved My food with the barcode.
 * Synthetic products and figures.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Text } from 'react-native';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';
import BarcodeRoute from '@/app/foods/barcode/[code]';
import NewFood from '@/app/foods/new';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import * as syncModule from '@/data/sync';
import { resetSyncRuntime } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { BARCODE_COPY } from '@/features/foods/barcode/copy';
import { myFoods } from '@/features/foods/schema';
import * as labelPhoto from '@/features/meal/labelPhoto';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { lookupBarcode } from '../lookup';
import * as packagePhoto from '../packagePhoto';
import { NOT_A_PANEL, packageDraftOf, readPackagePhotos, TOO_LARGE } from '../packagePhoto';
import { PACKAGE_COPY } from '../PackagePhotos';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const CODE = '2000000000022';
const PACKAGE = {
  kind: 'package' as const,
  name: 'Oat bar, cocoa',
  brand: 'Example Foods',
  packageSize: '6 × 40 g',
  servingSize: '1 bar (40 g)',
  servingGrams: 40,
  perServing: { kcal: 190, proteinG: 20, nutrients: { fatG: 7, carbsG: 18, sugarG: 6, saturatedFatG: 2 } },
  per100g: null,
  confidence: 'high',
  unclear: ['sugarG', 'saturatedFatG'],
  notes: null,
};
const photos = { panel: new Uint8Array([1]), panelSmaller: new Uint8Array([2]), front: new Uint8Array([3]) };
/** The form's parts as [name, value] (the test runtime's FormData, or React Native's `_parts`). */
const entriesOf = (body: unknown): [string, unknown][] => {
  const b = body as { entries?: () => Iterable<[string, unknown]>; _parts?: [string, unknown][] };
  return typeof b.entries === 'function' ? [...b.entries()] : (b._parts ?? []);
};
const partsOf = (body: unknown) => entriesOf(body).map(([k]) => k);

let db: Db;
let api: jest.SpyInstance;
beforeEach(() => {
  setClock(() => Date.parse('2026-12-20T12:30:00Z'));
  resetSyncRuntime();
  resetAppConfig();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: 'UTC', units: 'metric', theme: 'dark' } as unknown as Profile });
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

describe('packageDraftOf', () => {
  it('fills the form per serving, takes known nutrients only, and marks only known unclear keys', () => {
    const r = packageDraftOf(PACKAGE, CODE);
    expect(r.draft).toMatchObject({ name: 'Oat bar, cocoa', brand: 'Example Foods', servingSize: '1 bar (40 g)', kcal: '190', protein: '20', source: 'label', barcode: CODE });
    expect(r.draft.nutrients).toEqual({ fatG: '7', carbsG: '18', sugarG: '6', fibreG: '', sodiumMg: '' });
    expect(r.draft).not.toHaveProperty('dataSource');
    expect(r.check).toEqual(['sugarG']);
    expect(r.note).toBe('Pack: 6 × 40 g');
  });

  it('a missing name is left for the user to type, and marked (§2)', () => {
    const r = packageDraftOf({ ...PACKAGE, name: null, unclear: [] }, CODE);
    expect(r.draft.name).toBe('');
    expect(r.check).toEqual(['name']);
  });
});

describe('readPackagePhotos', () => {
  it('sends mode, the panel and the front (never the barcode), and reads the package answer', async () => {
    api.mockResolvedValueOnce({ data: PACKAGE });
    const r = await readPackagePhotos(photos, CODE);
    expect(api.mock.calls[0][0]).toBe('/api/estimate/photo');
    expect(partsOf(api.mock.calls[0][1].body)).toEqual(['mode', 'image', 'front']);
    expect(entriesOf(api.mock.calls[0][1].body).map(([, v]) => String(v))).not.toContainEqual(expect.stringContaining(CODE));
    expect(r).toMatchObject({ ok: true, read: { check: ['sugarG'] } });
  });

  it('no front: mode and the panel only', async () => {
    api.mockResolvedValueOnce({ data: PACKAGE });
    await readPackagePhotos({ ...photos, front: null }, CODE);
    expect(partsOf(api.mock.calls[0][1].body)).toEqual(['mode', 'image']);
  });

  it('a photo with no panel says so', async () => {
    api.mockResolvedValueOnce({ data: { kind: 'unknown', wanted: 'package', reason: 'no panel' } });
    expect(await readPackagePhotos(photos, CODE)).toEqual({ ok: false, message: NOT_A_PANEL });
  });

  it('a 413 is tried once more with the smaller panel; twice is "too large"', async () => {
    api.mockRejectedValueOnce(new ApiError('invalid', { status: 413 })).mockResolvedValueOnce({ data: PACKAGE });
    expect(await readPackagePhotos(photos, CODE)).toMatchObject({ ok: true });
    expect(api).toHaveBeenCalledTimes(2);
    api.mockReset();
    api.mockRejectedValue(new ApiError('invalid', { status: 413 }));
    expect(await readPackagePhotos(photos, CODE)).toEqual({ ok: false, message: TOO_LARGE });
  });
});

describe('the lookup checks the user\'s own foods first (§3a)', () => {
  it('sends myFoods only with packagePhoto, and reads an own-food hit', async () => {
    api.mockResolvedValueOnce({ found: false });
    await lookupBarcode(CODE);
    expect(JSON.parse(api.mock.calls[0][1].body as string)).toEqual({ data: { code: CODE } });
    useAppConfig.setState({ packagePhoto: true });
    api.mockResolvedValueOnce({ data: { found: true, barcode: CODE, myFood: { documentId: 'doc-oat' } } });
    expect(await lookupBarcode(CODE)).toEqual({ kind: 'mine', documentId: 'doc-oat' });
    expect(JSON.parse(api.mock.calls[1][1].body as string)).toEqual({ data: { code: CODE, myFoods: true } });
  });
});

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: () => <Text>home</Text>, 'foods/new': NewFood, 'foods/barcode/[code]': BarcodeRoute };
const ops = () => db.select().from(outbox).all();

describe('from a miss to a My food with the barcode', () => {
  it('without packagePhoto a miss offers only the label, as before', async () => {
    api.mockResolvedValueOnce({ found: false });
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    expect(await screen.findByTestId('barcode-message')).toHaveTextContent(BARCODE_COPY.notFound);
    expect(screen.queryByTestId('package-photos')).toBeNull();
  });

  it('with packagePhoto the miss line ends at "yet": one "instead", on the photos line (QA 2 on #1078)', async () => {
    useAppConfig.setState({ packagePhoto: true });
    api.mockResolvedValueOnce({ found: false });
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    expect(await screen.findByTestId('barcode-message')).toHaveTextContent(BARCODE_COPY.notFoundPhotos);
    expect(screen.getByTestId('barcode-message')).not.toHaveTextContent(/instead/);
    expect(screen.getByTestId('package-photos')).toBeOnTheScreen();
  });

  it('panel, Skip the front, read: the form opens prefilled with the checks, and Add food saves the barcode with no dataSource', async () => {
    useAppConfig.setState({ packagePhoto: true });
    api.mockResolvedValueOnce({ found: false });
    jest.spyOn(labelPhoto, 'pickLabelPhoto').mockResolvedValue({ ok: true, uri: 'file:///cache/panel.jpg', width: 1200, height: 900 });
    jest.spyOn(packagePhoto, 'preparePackagePhotos').mockResolvedValue({ ...photos, front: null });
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    await fireEvent.press(await screen.findByRole('button', { name: PACKAGE_COPY.panelCamera }));
    expect(await screen.findByText(PACKAGE_COPY.frontAsk)).toBeOnTheScreen();
    api.mockResolvedValueOnce({ data: PACKAGE });
    await fireEvent.press(screen.getByRole('button', { name: PACKAGE_COPY.skip }));

    expect(await screen.findByLabelText('Name')).toHaveDisplayValue('Oat bar, cocoa');
    expect(screen.getByTestId('food-package-note')).toHaveTextContent('Pack: 6 × 40 g', { exact: false });
    expect(screen.getAllByTestId('food-check')).toHaveLength(1);
    expect(screen.getByLabelText('Sugar, g')).toHaveDisplayValue('6');

    await fireEvent.press(screen.getByRole('button', { name: 'Add food' }));
    await waitFor(() => expect(ops()).toHaveLength(1));
    expect(ops()[0].payload).toMatchObject({ name: 'Oat bar, cocoa', kcalPerServing: 190, proteinPerServing: 20, source: 'label', barcode: CODE });
    expect(ops()[0].payload).not.toHaveProperty('dataSource');
    expect((ops()[0].payload as { nutrients?: object }).nutrients).toEqual({ fatG: 7, carbsG: 18, sugarG: 6 });
  });

  it('an own-food hit opens that food to log, with no Save and no Open Food Facts line', async () => {
    useAppConfig.setState({ packagePhoto: true });
    db.insert(myFoods)
      .values({
        clientId: 'c0000000-0000-4000-8000-000000000001',
        documentId: 'doc-oat',
        updatedAt: '2026-12-19T10:00:00.000Z',
        name: 'Oat bar, cocoa',
        brand: 'Example Foods',
        servingSize: '1 bar (40 g)',
        kcalPerServing: 190,
        proteinPerServing: 20,
        source: 'label',
      } as never)
      .run();
    api.mockResolvedValueOnce({ data: { found: true, barcode: CODE, myFood: { documentId: 'doc-oat' } } });
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    expect(await screen.findByText('Oat bar, cocoa')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: BARCODE_COPY.logNow })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: BARCODE_COPY.saveFood })).toBeNull();
    expect(screen.queryByText(BARCODE_COPY.dataFrom, { exact: false })).toBeNull();
  });
});

describe('an own-food hit this phone only has deleted (QA 2 on #1078)', () => {
  it('syncs once, then says it shows once foods sync; never spins for good', async () => {
    useAppConfig.setState({ packagePhoto: true });
    db.insert(myFoods)
      .values({
        clientId: 'c0000000-0000-4000-8000-000000000002',
        documentId: 'doc-gone',
        updatedAt: '2026-12-19T10:00:00.000Z',
        deletedAt: '2026-12-19T11:00:00.000Z',
        name: 'Oat bar, cocoa',
        servingSize: '1 bar (40 g)',
        kcalPerServing: 190,
        proteinPerServing: 20,
        source: 'label',
      } as never)
      .run();
    const sync = jest.spyOn(syncModule, 'syncAll').mockResolvedValue(undefined as never);
    api.mockResolvedValueOnce({ data: { found: true, barcode: CODE, myFood: { documentId: 'doc-gone' } } });
    await renderRouter(routes, { initialUrl: `/foods/barcode/${CODE}` });
    expect(await screen.findByTestId('barcode-mine-later')).toHaveTextContent(BARCODE_COPY.mineLater);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: BARCODE_COPY.logNow })).toBeNull();
  });
});
