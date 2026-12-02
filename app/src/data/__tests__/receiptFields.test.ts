/**
 * Receipt photos (photo.md): `meal_entries.photoKind` is asked for and sent only once the server
 * announces `receiptPhoto`. An older or self-hosted server answers 400 "Invalid key" for an
 * attribute it doesn't have, which would stop every meal pull.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { saveReceiptMeal } from '@/features/photo/receipt';
import Storage from 'expo-sqlite/kv-store';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { mealEntries } from '../schema';
import { ENTITY_FIELDS, requestFields, flush, pull, pulledFieldsKey, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-11-28T20:30:00.000Z');
let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  resetAppConfig();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => setClock(null));

const mealFields = () =>
  server.requests
    .filter((r) => r.method === 'GET' && r.path === '/api/meal-entries')
    .map((r) => Object.entries(r.query).filter(([k]) => k.startsWith('fields[')).map(([, v]) => v));

const SUB = { name: 'Turkey sub', portion: '8 in', calories: 520, proteinG: 33 };

it('asks for photoKind only once the server announces receiptPhoto', async () => {
  expect(ENTITY_FIELDS.meal_entries).toContain('photoKind');
  expect(requestFields('meal_entries')).not.toContain('photoKind');
  await pull(db, server.api, 'meal_entries');
  expect(mealFields().at(-1)).not.toContain('photoKind');

  useAppConfig.setState({ receiptPhoto: true });
  expect(requestFields('meal_entries')).toContain('photoKind');
  await pull(db, server.api, 'meal_entries');
  expect(mealFields().at(-1)).toContain('photoKind');
  expect(Storage.getItemSync(pulledFieldsKey('meal_entries'))).toBe(ENTITY_FIELDS.meal_entries.join(','));
});

it('turning receiptPhoto on pulls meals again, so a receipt meal saved elsewhere gets its mark', async () => {
  const seeded = server.seed('meal-entries', {
    clientId: 'c0000000-0000-4000-8000-000000000001',
    eatenAt: '2026-11-28T20:00:00.000Z',
    localDate: '2026-11-28',
    slot: 'lunch',
    description: 'Sandwich shop: Turkey sub',
    items: [SUB],
    calories: 520,
    proteinG: 33,
    source: 'photo',
    photoKind: 'receipt',
    estimateStatus: 'done',
  });
  await pull(db, server.api, 'meal_entries');
  expect(db.select().from(mealEntries).get()!.photoKind).toBeNull();

  useAppConfig.setState({ receiptPhoto: true });
  await pull(db, server.api, 'meal_entries');
  const row = db.select().from(mealEntries).get()!;
  expect(row.documentId).toBe(seeded.documentId);
  expect(row.photoKind).toBe('receipt');
});

it('sends photoKind on a create only to a server that has it', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await saveReceiptMeal(db, { description: 'Turkey sub', items: [SUB], slot: 'lunch', tz: 'America/Los_Angeles', at: T0 });
  // The flag went off before the flush (an older server after a switch): the key is left out
  useAppConfig.setState({ receiptPhoto: false });
  await flush(db, server.api);
  const create = server.requests.find((r) => r.method === 'POST' && r.path === '/api/meal-entries');
  expect(create?.body?.data).toMatchObject({ source: 'photo', calories: 520 });
  expect(create?.body?.data).not.toHaveProperty('photoKind');
});

it('a create with the flag on carries photoKind: receipt', async () => {
  useAppConfig.setState({ receiptPhoto: true });
  await saveReceiptMeal(db, { description: 'Turkey sub', items: [SUB], slot: 'lunch', tz: 'America/Los_Angeles', at: T0 });
  await flush(db, server.api);
  const create = server.requests.find((r) => r.method === 'POST' && r.path === '/api/meal-entries');
  expect(create?.body?.data).toMatchObject({ source: 'photo', photoKind: 'receipt' });
  expect(server.violations).toEqual([]);
});
