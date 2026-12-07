/**
 * "Is this you?" (P3 PR 2): held Health Connect weigh-ins, newest first, with Yes (saved like any
 * import) and No (dropped for good). Nothing renders when nothing is held.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { weightEntries } from '@/data/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { HeldWeighIns } from '../HeldWeighIns';
import { HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '../healthState';

let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({ useDb: () => mockDb, useOptionalDb: () => mockDb }));

const renderIt = () =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <HeldWeighIns />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  mockDb = createDb('memory');
  Storage.removeItemSync(HC_STATE_KEY);
  resetHealthStateForTests();
});

it('nothing held: nothing shows', async () => {
  await renderIt();
  expect(screen.queryByTestId('held-weigh-ins')).toBeNull();
});

it('newest first; Yes saves it as a Health Connect weigh-in, No drops it for good', async () => {
  setHealthState({
    weightPending: [
      { id: 'old1', time: '2026-12-01T07:00:00.000Z', offsetSeconds: 0, kg: 63 },
      { id: 'new1', time: '2026-12-02T07:00:00.000Z', offsetSeconds: 0, kg: 60 },
    ],
  });
  await renderIt();
  expect(screen.getByText('Is this you?')).toBeOnTheScreen();
  const rows = screen.getAllByTestId('held-weigh-in');
  expect(rows).toHaveLength(2);
  await fireEvent.press(screen.getAllByText("Yes, it's me")[0]);
  await waitFor(() => expect(mockDb.select().from(weightEntries).all()).toHaveLength(1));
  expect(mockDb.select().from(weightEntries).all()[0]).toMatchObject({ externalId: 'new1', source: 'health_connect', weightKg: 60 });
  await fireEvent.press(screen.getByText('No'));
  expect(readHealthState()).toMatchObject({ weightPending: [], weightRejected: ['old1'] });
  expect(mockDb.select().from(weightEntries).all()).toHaveLength(1);
});
