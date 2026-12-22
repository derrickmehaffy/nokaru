/**
 * Settings › Gym › Import history (#955): pick, Strong's unit, the names (pick or skip), import with
 * progress, then the summary; "Remove imported sessions" with a confirm. The picker and the server
 * are stubbed; the file is synthetic.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Storage from 'expo-sqlite/kv-store';

import ImportRoute from '@/app/settings/import-history';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { LIBRARY_EXERCISES } from '../../library';
import { workoutSessions } from '../../schema';
import { ImportHistoryRow } from '../ImportHistoryRow';

const mockPick = jest.fn();
jest.mock('../pickFile', () => ({ pickExportFile: () => mockPick() }));
jest.mock('@/auth/me', () => ({ getMe: async () => ({ user: { documentId: 'acct1', name: null, email: 'a@example.com' }, role: 'Member', profile: null }) }));
const mockApi = jest.fn();
jest.mock('@/api/client', () => ({ ...jest.requireActual('@/api/client'), apiFetch: (...a: unknown[]) => mockApi(...a) }));

const lib = LIBRARY_EXERCISES.find((e) => e.isMain)!;
const header = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE';
const line = (date: string, ex: string, w: number) => `${date},Day,1h,${ex},1,${w},10,,,,,`;
const FILE = [header, line('2025-03-04 18:00:00', lib.name, 27.9), line('2025-03-04 18:00:00', 'Zorb Curl', 5), line('2025-03-06 07:00:00', lib.name, 31.5)].join('\n');

let db: Db;
const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function Root() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const routes = { _layout: Root, 'settings/gym': () => <ImportHistoryRow />, 'settings/import-history': ImportRoute };

beforeEach(() => {
  setClock(() => Date.parse('2026-12-20T15:00:00.000Z'));
  resetAppConfig();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  mockPick.mockReset();
  for (const k of ['gym.importDumbbells.strong', 'gym.importDumbbells.hevy', 'gym.importNames.strong', 'gym.importNames.hevy']) Storage.removeItemSync(k);
  mockApi.mockReset();
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path !== '/api/workout-sessions/import') throw new Error(`unexpected ${path}`);
    const { sessions } = JSON.parse(init!.body as string) as { sessions: { clientId: string }[] };
    return { results: sessions.map((s) => ({ clientId: s.clientId, status: 'created', documentId: 'd' })) };
  });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('the Settings row shows only while the server takes imports', async () => {
  await renderRouter(routes, { initialUrl: '/settings/gym' });
  expect(screen.queryByTestId('import-history-row')).toBeNull();
  useAppConfig.setState({ liftImport: true });
  expect(await screen.findByTestId('import-history-row')).toBeOnTheScreen();
});

it('Strong: the unit, an unmatched name skipped, then 2 sessions imported in one call', async () => {
  mockPick.mockResolvedValue({ text: FILE });
  await renderRouter(routes, { initialUrl: '/settings/import-history' });
  await fireEvent.press(screen.getByTestId('import-from-strong'));
  await fireEvent.press(await screen.findByTestId('import-unit-kg'));
  expect(await screen.findByTestId('import-summary')).toHaveTextContent('2 sessions, 3 sets, 2025-03-04 to 2025-03-06');
  // An unmatched name holds Import until it's chosen or skipped
  expect(screen.getByTestId('import-to-choose')).toHaveTextContent('1 name to choose');
  expect(screen.getByTestId('import-run')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('import-name-zorb-curl-skip'));
  await fireEvent.press(screen.getByTestId('import-run'));
  await waitFor(() => expect(screen.getByTestId('import-result')).toHaveTextContent(/^Imported 2 sessions\. They're in History\./));
  expect(mockApi).toHaveBeenCalledTimes(1);
  const sent = JSON.parse(mockApi.mock.calls[0][1].body).sessions;
  expect(sent.map((s: { sets: { weight: number; unit: string }[]; importedFrom: string; sequenceNo: number }) => [s.importedFrom, s.sequenceNo, s.sets.map((x) => `${x.weight} ${x.unit}`)])).toEqual([
    ['strong', 1, ['27.9 kg']],
    ['strong', 1, ['31.5 kg']],
  ]);
});

it('a file with a two-dumbbell lift asks how it shows dumbbells, beside one real row, before Import', async () => {
  const file = [header, line('2025-03-04 18:00:00', 'DB Thing', 40)].join('\n');
  mockPick.mockResolvedValue({ text: file });
  await renderRouter(routes, { initialUrl: '/settings/import-history' });
  await fireEvent.press(screen.getByTestId('import-from-strong'));
  await fireEvent.press(await screen.findByTestId('import-unit-lb'));
  await fireEvent.press(await screen.findByTestId('import-name-db-thing-pick'));
  await fireEvent.changeText(screen.getByTestId('import-pick-search'), 'curl');
  await fireEvent.press(screen.getByTestId('import-pick-db-curl'));
  expect(await screen.findByTestId('import-dumbbells')).toHaveTextContent(/If you lifted a 20 lb dumbbell in each hand, this file shows:.*From your file: DB Thing, 40 lb × 10/);
  expect(screen.getByTestId('import-run')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('import-dumbbells-pair'));
  await fireEvent.press(screen.getByTestId('import-run'));
  await waitFor(() => expect(screen.getByTestId('import-result')).toBeOnTheScreen());
  expect(JSON.parse(mockApi.mock.calls[0][1].body).sessions[0].sets[0]).toMatchObject({ exerciseId: expect.any(String), weight: 20, unit: 'lb' });
});

it('a Hevy file picked as Strong is refused with the reason', async () => {
  mockPick.mockResolvedValue({ text: 'title,start_time,end_time,exercise_title,set_index,set_type,weight_kg,reps\nA,"5 Mar 2025, 07:10","5 Mar 2025, 07:58",Row,0,normal,30,10' });
  await renderRouter(routes, { initialUrl: '/settings/import-history' });
  await fireEvent.press(screen.getByTestId('import-from-strong'));
  expect(await screen.findByTestId('import-error')).toHaveTextContent('This looks like a Hevy export, not Strong. Choose Hevy instead.');
  expect(mockApi).not.toHaveBeenCalled();
});

it('remove: a confirm, then only that app\'s imports go', async () => {
  const t = '2025-01-05T10:00:00.000Z';
  db.insert(workoutSessions)
    .values({ clientId: 'b0000000-0000-4000-8000-000000000900', documentId: 'd1', updatedAt: t, deletedAt: null, localDate: '2025-01-05', startedAt: t, endedAt: t, sequenceNo: 1, planWeek: 1, sets: [], cardio: [], importedFrom: 'strong' })
    .run();
  await renderRouter(routes, { initialUrl: '/settings/import-history' });
  await fireEvent.press(await screen.findByTestId('import-remove-strong'));
  expect(screen.getByText(/^Remove 1 session imported from Strong\? Your Nokaru sessions stay\./)).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('import-remove-yes'));
  await waitFor(() => expect(screen.queryByTestId('import-remove-strong')).toBeNull());
  expect(db.select().from(workoutSessions).all()[0]!.deletedAt).not.toBeNull();
});
