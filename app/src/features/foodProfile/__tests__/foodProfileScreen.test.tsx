import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import FoodProfileRoute from '@/app/settings/food-profile';
import { setClock } from '@/data/clock';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useFoodProfileRowShown } from '@/features/foodProfile/FoodProfileRow';
import { useNetwork } from '@/state/network';
import { clearProfile, useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { STEP_SETTLE_MS, summaryOf } from '../FoodProfileScreen';
import { readFoodProfile } from '../schema';
import { clearFoodProfileLocal, useFoodProfile } from '../store';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

/** The fake server's one food-profile row and what it was asked. */
const mockServer = { row: null as Record<string, unknown> | null, reqs: [] as { method: string; body: unknown }[] };
jest.mock('@/api/client', () => {
  const actual = jest.requireActual('@/api/client');
  return {
    ...actual,
    apiFetch: jest.fn(async (path: string, init?: RequestInit) => {
      if (path !== '/api/me/food-profile') throw new actual.ApiError('server', { status: 404 });
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      mockServer.reqs.push({ method, body });
      if (method === 'GET') return { data: mockServer.row };
      if (method === 'DELETE') {
        mockServer.row = null;
        return undefined;
      }
      const { finished, ...fields } = body.data;
      mockServer.row = { ...(mockServer.row ?? {}), ...fields, ...(finished ? { answeredAt: '2026-12-10T09:00:00.000Z' } : {}) };
      return { data: mockServer.row };
    }),
  };
});

function Root() {
  return (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <Stack screenOptions={{ headerShown: false }} />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
function RowShown() {
  return <Text testID="row-shown">{String(useFoodProfileRowShown())}</Text>;
}
const routes = { _layout: Root, index: RowShown, 'settings/food-profile': FoodProfileRoute };

const patches = () => mockServer.reqs.filter((r) => r.method === 'PATCH');
/** The test clock: each tap comes a second after the last, so a question has settled (STEP_SETTLE_MS). */
let clockMs = 0;
const tap = async (id: string) => {
  clockMs += 1000;
  await fireEvent.press(screen.getByTestId(id));
};

beforeEach(() => {
  clockMs = Date.parse('2026-12-10T09:00:00.000Z');
  setClock(() => clockMs);
  mockServer.row = null;
  mockServer.reqs = [];
  clearFoodProfileLocal();
  clearProfile();
  useAppConfig.setState({ foodProfile: true });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
});

afterEach(() => setClock(null));

describe('the food questions (food-profile.md §3)', () => {
  it('goes through all of them: answers, skips and "None of these", then one save with finished', async () => {
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    await tap('food-profile-start');

    // 1. Cuisines
    expect(screen.getByText('Question 1 of 10')).toBeTruthy();
    expect(screen.getByTestId('food-profile-next')).toHaveTextContent('None of these');
    await tap('food-profile-pick-korean');
    expect(within(screen.getByTestId('food-profile-pick-korean')).getByText('Picked')).toBeTruthy();
    expect(screen.getByTestId('food-profile-next')).toHaveTextContent('Next');
    await tap('food-profile-next');
    // 2. Proteins
    await tap('food-profile-rate-tofu-love');
    await tap('food-profile-next');
    // 3. Dairy: skipped
    await tap('food-profile-skip');
    // 4. Avoid: a duplicate is refused, control characters go
    await fireEvent.changeText(screen.getByTestId('food-profile-avoid-input'), 'Okra\u0007');
    await tap('food-profile-avoid-add');
    await fireEvent.changeText(screen.getByTestId('food-profile-avoid-input'), ' OKRA ');
    await tap('food-profile-avoid-add');
    expect(screen.getByText('Already on your list.')).toBeTruthy();
    await tap('food-profile-next');
    // 5. Textures: none of these
    await tap('food-profile-next');
    // 6. Spice
    await tap('food-profile-pick-mild');
    await tap('food-profile-next');
    // 7–10 skipped
    for (let i = 0; i < 4; i++) await tap('food-profile-skip');
    // Anything else?
    expect(screen.getByTestId('food-profile-question-notes')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('food-profile-notes'), 'Packed lunches\nfor the train');
    await tap('food-profile-next');

    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0].body).toEqual({
      data: {
        cuisines: ['korean'],
        proteins: [{ item: 'tofu', rating: 'love' }],
        avoid: [{ item: 'Okra', scope: 'any' }],
        textures: [],
        spice: 'mild',
        notes: 'Packed lunches for the train',
        finished: true,
      },
    });
    await waitFor(() => expect(useFoodProfile.getState().record).toBeNull());
    // The summary: answers, "None" for an empty list, "Not answered" for a skipped one
    expect(within(screen.getByTestId('food-profile-q-cuisines')).getByText('Korean')).toBeTruthy();
    expect(within(screen.getByTestId('food-profile-q-textures')).getByText('None')).toBeTruthy();
    expect(within(screen.getByTestId('food-profile-q-dairy')).getByText('Not answered')).toBeTruthy();
    expect(screen.getByTestId('food-profile-start')).toHaveTextContent('Go through them again');
  });

  it('each question starts at the top: a new scroll view per step, so a quick second tap never answers the next one unseen', async () => {
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    await tap('food-profile-start');
    const first = screen.getByTestId('settings-scroll');
    await fireEvent.scroll(first, { nativeEvent: { contentOffset: { x: 0, y: 600 }, contentSize: { width: 360, height: 1400 }, layoutMeasurement: { width: 360, height: 700 } } });
    await tap('food-profile-next'); // question 2
    await waitFor(() => expect(screen.getByText('Question 2 of 10')).toBeTruthy());
    const second = screen.getByTestId('settings-scroll');
    expect(second).not.toBe(first);
    await waitFor(() => expect(screen.getByTestId('food-profile-skip')).toBeEnabled()); // the first answer has saved
    await tap('food-profile-skip'); // question 3
    await waitFor(() => expect(screen.getByText('Question 3 of 10')).toBeTruthy());
    expect(screen.getByTestId('settings-scroll')).not.toBe(second);
  });

  it('a quick second tap on a new question (Next, Skip or a choice) is ignored until it has been on screen a moment', async () => {
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    await tap('food-profile-start');
    await tap('food-profile-pick-korean');
    await tap('food-profile-next'); // question 2
    expect(screen.getByText('Question 2 of 10')).toBeTruthy();
    // The double tap's second half, at once and just under the settle time: Next and Skip both ignored
    await fireEvent.press(screen.getByTestId('food-profile-next'));
    clockMs += STEP_SETTLE_MS - 1;
    await fireEvent.press(screen.getByTestId('food-profile-skip'));
    await fireEvent.press(screen.getByTestId('food-profile-rate-tofu-love'));
    expect(screen.getByText('Question 2 of 10')).toBeTruthy();
    expect(screen.getByTestId('food-profile-question-proteins')).toBeTruthy();
    expect(within(screen.getByTestId('food-profile-rate-tofu-love')).queryByText('Picked')).toBeNull();
    // Once it has settled, a tap counts
    clockMs += 1;
    await fireEvent.press(screen.getByTestId('food-profile-skip'));
    expect(screen.getByText('Question 3 of 10')).toBeTruthy();
  });

  it('every kind of choice on a new question waits out the settle time: picks, avoid scope, Add, remove, a single pick', async () => {
    mockServer.row = { avoid: [{ item: 'Okra', scope: 'any' }] };
    /** A press with no time passing: the second half of a double tap. */
    const quick = async (id: string) => fireEvent.press(screen.getByTestId(id));
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    await waitFor(() => expect(within(screen.getByTestId('food-profile-q-avoid')).getByText(/Okra/)).toBeTruthy());
    await tap('food-profile-start');
    // 1. Cuisines: a pick
    await quick('food-profile-pick-korean');
    expect(within(screen.getByTestId('food-profile-pick-korean')).queryByText('Picked')).toBeNull();
    await tap('food-profile-skip');
    await tap('food-profile-skip');
    await tap('food-profile-skip');
    // 4. Avoid: the scope, Add and remove
    expect(screen.getByTestId('food-profile-question-avoid')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('food-profile-avoid-input'), 'Celery');
    await quick('food-profile-scope-visible');
    await quick('food-profile-avoid-add');
    await quick('food-profile-avoid-remove-okra');
    expect(screen.getByTestId('food-profile-scope-visible')).not.toBeChecked();
    expect(screen.queryByText(/Celery/)).toBeNull();
    expect(screen.getByTestId('food-profile-avoid-remove-okra')).toBeTruthy();
    await tap('food-profile-skip');
    await tap('food-profile-skip');
    // 6. Spice: a single pick
    await quick('food-profile-pick-mild');
    expect(within(screen.getByTestId('food-profile-pick-mild')).queryByText('Picked')).toBeNull();
    // Settled, the same taps count
    clockMs += STEP_SETTLE_MS;
    await quick('food-profile-pick-mild');
    expect(within(screen.getByTestId('food-profile-pick-mild')).getByText('Picked')).toBeTruthy();
  });

  it('editing one question keeps a value this app does not know (§2)', async () => {
    mockServer.row = { cuisines: ['peruvian', 'thai'] };
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    await waitFor(() => expect(within(screen.getByTestId('food-profile-q-cuisines')).getByText('peruvian, Thai')).toBeTruthy());
    await tap('food-profile-q-cuisines');
    expect(within(screen.getByTestId('food-profile-pick-thai')).getByText('Picked')).toBeTruthy();
    await tap('food-profile-pick-korean');
    expect(screen.getByTestId('food-profile-next')).toHaveTextContent('Done');
    await tap('food-profile-next');
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0].body).toEqual({ data: { cuisines: ['korean', 'thai', 'peruvian'] } });
    expect(screen.getByTestId('food-profile')).toBeTruthy();
  });

  it('"Clear my answers" asks first, then deletes them', async () => {
    mockServer.row = { spice: 'hot' };
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    await waitFor(() => expect(screen.getByTestId('food-profile-clear-open')).toBeTruthy());
    await tap('food-profile-clear-open');
    const sheet = screen.getByTestId('food-profile-clear-panel');
    await fireEvent.press(within(sheet).getByText('Keep them'));
    expect(mockServer.reqs.some((r) => r.method === 'DELETE')).toBe(false);
    await tap('food-profile-clear-open');
    await fireEvent.press(within(screen.getByTestId('food-profile-clear-panel')).getByText('Clear answers'));
    await waitFor(() => expect(mockServer.reqs.some((r) => r.method === 'DELETE')).toBe(true));
    await waitFor(() => expect(within(screen.getByTestId('food-profile-q-spice')).getByText('Not answered')).toBeTruthy());
    expect(screen.queryByTestId('food-profile-clear-open')).toBeNull();
  });

  it('is hidden by the eating-disorder setting, and without the server flag (§1, §6)', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.getByTestId('row-shown')).toHaveTextContent('true');
    useAppConfig.setState({ foodProfile: false });
    await waitFor(() => expect(screen.getByTestId('row-shown')).toHaveTextContent('false'));
    useAppConfig.setState({ foodProfile: true });
    useProfile.setState({ profile: { eatingDisorderSafe: true } as never });
    await waitFor(() => expect(screen.getByTestId('row-shown')).toHaveTextContent('false'));
  });

  it('the route shows nothing while the eating-disorder setting is on', async () => {
    useProfile.setState({ profile: { eatingDisorderSafe: true } as never });
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    expect(screen.queryByTestId('food-profile')).toBeNull();
  });

  it('without the server flag the route shows nothing and never calls the server (§6)', async () => {
    useAppConfig.setState({ foodProfile: false });
    await renderRouter(routes, { initialUrl: '/settings/food-profile' });
    expect(screen.queryByTestId('food-profile')).toBeNull();
    await act(async () => undefined);
    expect(mockServer.reqs).toEqual([]);
  });

  it('the summary shows every stored answer, including values this app does not know', () => {
    const p = readFoodProfile({
      cuisines: ['thai', 'peruvian'],
      proteins: [{ item: 'tofu', rating: 'love' }, { item: 'seitan', rating: 'sometimes' }],
      avoid: [{ item: 'Okra', scope: 'visible' }],
      spice: 'extraHot',
      notes: 'Packed lunches',
    });
    expect(summaryOf(p, 'cuisines')).toBe('Thai, peruvian');
    expect(summaryOf(p, 'proteins')).toBe('Tofu: love, seitan: sometimes');
    expect(summaryOf(p, 'avoid')).toBe('Okra (fine blended or powdered)');
    expect(summaryOf(p, 'spice')).toBe('extraHot');
    expect(summaryOf(p, 'notes')).toBe('Packed lunches');
  });
});
