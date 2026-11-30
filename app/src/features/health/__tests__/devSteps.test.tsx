/**
 * L2 device step: Developer options › "Insert sample steps" writes 14 days of the check-in vectors'
 * dailySteps on this device only (no outbox op, no request), never over a real day, and can't
 * exist in a release build (__DEV__ false: no row, and the functions refuse).
 */
import { render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { listOps } from '@/data/outbox';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { ThemeProvider } from '@/theme/ThemeProvider';
import rawVectors from '../../../../../server/tests/fixtures/checkin/checkin-vectors.json';
import { saveDaySteps, stepsBetween } from '../data';
import { DEV_STEPS_KEY, sampleStepsHere } from '../devSample';
import { DevStepsRows } from '../DevStepsRows';
import { insertSampleSteps, removeSampleSteps, SAMPLE_DAILY_STEPS } from '../devSteps';
import { dailyStepsCarryOver } from '../merge';
import { dailySteps } from '../schema';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let db: Db;
const fetchMock = jest.fn(() => new Promise<Response>(() => undefined));
const realFetch = globalThis.fetch;
const dev = globalThis as unknown as { __DEV__: boolean };
const TODAY = '2026-11-30';

beforeEach(() => {
  db = createMemoryDb();
  Storage.removeItemSync(DEV_STEPS_KEY);
  setClock(() => Date.parse('2026-11-30T12:00:00.000Z'));
  fetchMock.mockClear();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  dev.__DEV__ = true;
  setClock(null);
  globalThis.fetch = realFetch;
});

describe('Insert sample steps (dev builds)', () => {
  it("the values are the vectors' first stepsBaseline case (14 days of data)", () => {
    const first = (rawVectors as { stepsBaseline: { input: { dailySteps: number[] } }[] }).stepsBaseline[0];
    expect(SAMPLE_DAILY_STEPS).toEqual(first.input.dailySteps);
  });

  it('writes 14 days ending today, locally, with no op and no request', () => {
    insertSampleSteps(db, TODAY);
    const days = stepsBetween(db, '2026-11-01', TODAY);
    expect(days).toHaveLength(14);
    expect(days[0].localDate).toBe('2026-11-17');
    expect(days[13]).toEqual({ localDate: TODAY, steps: SAMPLE_DAILY_STEPS[13] });
    expect(listOps(db)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sampleStepsHere()).toBe(true);
  });

  it('never writes over a real day, and Remove deletes exactly the sample rows', () => {
    saveDaySteps(db, { localDate: '2026-11-20', steps: 9999, source: 'health_connect' });
    const realOps = listOps(db).length;
    insertSampleSteps(db, TODAY);
    expect(stepsBetween(db, '2026-11-20', '2026-11-20')).toEqual([{ localDate: '2026-11-20', steps: 9999 }]);
    removeSampleSteps(db);
    expect(db.select().from(dailySteps).all().map((r) => [r.localDate, r.steps])).toEqual([['2026-11-20', 9999]]);
    expect(listOps(db)).toHaveLength(realOps);
    expect(sampleStepsHere()).toBe(false);
  });

  it('a sample day never reaches the server through a clash merge', () => {
    insertSampleSteps(db, TODAY);
    expect(dailyStepsCarryOver({ steps: 9000, source: 'health_connect' }, { steps: 100, source: 'health_connect' })).toBeNull();
    removeSampleSteps(db);
    expect(dailyStepsCarryOver({ steps: 9000, source: 'health_connect' }, { steps: 100, source: 'health_connect' })).toEqual({ steps: 9000 });
  });

  it('an account wipe (server switch) forgets the sample with its rows (review M2)', () => {
    insertSampleSteps(db, TODAY);
    wipeLocal(db);
    expect(db.select().from(dailySteps).all()).toHaveLength(0);
    expect(Storage.getItemSync(DEV_STEPS_KEY)).toBeNull();
    expect(sampleStepsHere()).toBe(false);
  });

  it('the rows show in a dev build', async () => {
    await render(
      <ThemeProvider>
        <DbProvider db={db}>
          <DevStepsRows />
        </DbProvider>
      </ThemeProvider>,
    );
    expect(screen.getByText('Insert sample steps')).toBeOnTheScreen();
  });
});

describe('release builds (__DEV__ false)', () => {
  it('the row is not rendered', async () => {
    dev.__DEV__ = false;
    await render(
      <ThemeProvider>
        <DbProvider db={db}>
          <DevStepsRows />
        </DbProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByText('Insert sample steps')).toBeNull();
  });

  it('inserting and removing refuse and write nothing; the sample is never "here"', () => {
    Storage.setItemSync(DEV_STEPS_KEY, JSON.stringify({ rows: [] }));
    dev.__DEV__ = false;
    expect(() => insertSampleSteps(db, TODAY)).toThrow('development tool only');
    expect(() => removeSampleSteps(db)).toThrow('development tool only');
    expect(db.select().from(dailySteps).all()).toHaveLength(0);
    expect(sampleStepsHere()).toBe(false);
  });

  it('Developer options require the rows only under __DEV__', () => {
    const src = jest.requireActual<typeof import('fs')>('fs').readFileSync(
      require.resolve('@/features/settings/DeveloperScreen'),
      'utf8',
    );
    expect(src).not.toMatch(/import [^;]*features\/health\/(DevStepsRows|devSteps)/);
    expect(src).toMatch(/__DEV__\s*\?[\s\S]{0,120}require\('@\/features\/health\/DevStepsRows'\)/);
  });
});
