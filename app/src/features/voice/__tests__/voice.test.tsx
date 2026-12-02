/**
 * Voice logging (#384 P12) against a fake on-device recognizer: the mic shows only when it's
 * ready, the microphone is asked on first tap, what's heard goes into the box (never stored), and
 * a session stops on its own, on background, on blur and after the time limit.
 */
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { AppState, PermissionsAndroid, Platform, type AppStateStatus } from 'react-native';

import { LogBox } from '@/features/today/LogBox';
import { END_GRACE_MS, MAX_LISTEN_MS, resetVoice, VOICE_COPY } from '@/features/voice/voice';
import { useLogDraft } from '@/state/draft';
import { ThemeProvider } from '@/theme/ThemeProvider';

type Listener = (e: never) => void;
const mockSpeech = {
  availability: jest.fn(async (_l: string) => 'available' as string),
  start: jest.fn(),
  stop: jest.fn(),
  cancel: jest.fn(),
  listeners: new Map<string, Set<Listener>>(),
  addListener: jest.fn((event: string, l: Listener) => {
    const set = mockSpeech.listeners.get(event) ?? new Set();
    set.add(l);
    mockSpeech.listeners.set(event, set);
    return { remove: () => set.delete(l) };
  }),
  emit(event: string, payload: unknown) {
    for (const l of mockSpeech.listeners.get(event) ?? []) (l as (p: unknown) => void)(payload);
  },
};
jest.mock('../../../../modules/nokaru-speech', () => ({
  __esModule: true,
  get default() {
    return mockSpeech;
  },
}));

const appStateListeners = new Set<(s: AppStateStatus) => void>();

function Root() {
  return (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
function Today() {
  return <LogBox tz="America/Los_Angeles" onSend={() => undefined} />;
}
function Other() {
  return null;
}
const routes = { _layout: Root, index: Today, other: Other };

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  resetVoice();
  useLogDraft.getState().reset();
  mockSpeech.listeners.clear();
  mockSpeech.availability.mockReset().mockResolvedValue('available');
  mockSpeech.start.mockReset();
  mockSpeech.stop.mockReset();
  mockSpeech.cancel.mockReset();
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  appStateListeners.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, l) => {
    const fn = l as (s: AppStateStatus) => void;
    appStateListeners.add(fn);
    return { remove: () => appStateListeners.delete(fn) } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open() {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('log-box');
}
const emit = async (event: string, payload: unknown) => {
  await act(async () => mockSpeech.emit(event, payload));
};

it('shows no mic when on-device speech isn’t ready (no model, or Android 12)', async () => {
  for (const answer of ['none', 'unknown']) {
    resetVoice();
    mockSpeech.availability.mockResolvedValue(answer);
    await open();
    await waitFor(() => expect(mockSpeech.availability).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: VOICE_COPY.mic })).toBeNull();
  }
});

it('asks for the microphone on the first tap, then puts what was said into the box', async () => {
  await open();
  const mic = await screen.findByRole('button', { name: VOICE_COPY.mic });
  expect(PermissionsAndroid.request).not.toHaveBeenCalled();
  useLogDraft.getState().setText('coffee,');
  await fireEvent.press(mic);
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalledWith(expect.stringMatching(/^[a-z]{2}/i)));
  expect(PermissionsAndroid.request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);

  await emit('onPartial', { text: 'two eggs and' });
  expect(screen.getByTestId('voice-listening')).toHaveTextContent(/Listening… two eggs and$/);
  // Partial text is shown, never put in the box
  expect(useLogDraft.getState().text).toBe('coffee,');

  await emit('onResult', { text: 'two eggs and toast' });
  await emit('onEnd', {});
  expect(useLogDraft.getState().text).toBe('coffee, two eggs and toast');
  expect(screen.queryByTestId('voice-listening')).toBeNull();
  expect(screen.getByRole('button', { name: VOICE_COPY.mic })).toBeOnTheScreen();
});

it('the mic stops a session, keeping what was heard', async () => {
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  await fireEvent.press(screen.getByRole('button', { name: VOICE_COPY.stop }));
  expect(mockSpeech.stop).toHaveBeenCalled();
});

it('a refused microphone says so, and a "don’t ask again" offers the settings', async () => {
  (PermissionsAndroid.request as jest.Mock).mockResolvedValue(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  expect(await screen.findByTestId('voice-message')).toHaveTextContent(new RegExp(`^${VOICE_COPY.denied}`));
  expect(screen.getByRole('button', { name: VOICE_COPY.openSettings })).toBeOnTheScreen();
  expect(mockSpeech.start).not.toHaveBeenCalled();
});

it('nothing heard: says so, and the box is unchanged', async () => {
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  await emit('onError', { code: 'no_speech' });
  await emit('onEnd', {});
  expect(screen.getByTestId('voice-message')).toHaveTextContent(VOICE_COPY.noSpeech);
  expect(useLogDraft.getState().text).toBe('');
});

it('stops at once when the app leaves the foreground', async () => {
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  await act(async () => appStateListeners.forEach((l) => l('background')));
  expect(mockSpeech.cancel).toHaveBeenCalled();
  expect(screen.queryByTestId('voice-listening')).toBeNull();
});

it('stops when the screen loses focus', async () => {
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  await act(async () => router.push('/other'));
  await waitFor(() => expect(mockSpeech.cancel).toHaveBeenCalled());
});

it(`stops on its own after ${MAX_LISTEN_MS / 1000} s`, async () => {
  jest.useFakeTimers();
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  expect(mockSpeech.stop).not.toHaveBeenCalled();
  await act(async () => {
    jest.advanceTimersByTime(MAX_LISTEN_MS);
  });
  expect(mockSpeech.stop).toHaveBeenCalled();
});

it('a recognizer that never ends can\u2019t leave the box on "Listening…" (QA 1 on #390)', async () => {
  jest.useFakeTimers();
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  await act(async () => {
    jest.advanceTimersByTime(MAX_LISTEN_MS + END_GRACE_MS);
  });
  expect(mockSpeech.cancel).toHaveBeenCalled();
  expect(screen.queryByTestId('voice-listening')).toBeNull();
  expect(screen.getByRole('button', { name: VOICE_COPY.mic })).toBeOnTheScreen();
});

it('never writes what was heard to the logs', async () => {
  const spies = (['log', 'warn', 'error', 'info'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: VOICE_COPY.mic }));
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
  await emit('onPartial', { text: 'secret sandwich' });
  await emit('onResult', { text: 'secret sandwich' });
  await emit('onEnd', {});
  for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain('secret sandwich');
});
