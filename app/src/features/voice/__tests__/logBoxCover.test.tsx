/**
 * The log box on the cover with the mic (QA 1 on #390): above 1.3× font scale on the cover, camera,
 * mic and send move to a row under the field (App 1's #305 pattern), so the field keeps its width.
 * Jest has no layout engine: the fit is checked through structure and styles, as in coverLayout.
 */
import { Stack } from 'expo-router';
import { renderRouter, screen, within } from 'expo-router/testing-library';
import { Platform, StyleSheet } from 'react-native';

import { LogBox } from '@/features/today/LogBox';
import { resetVoice, VOICE_COPY } from '@/features/voice/voice';
import { useLogDraft } from '@/state/draft';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockDims = { width: 360, height: 840, scale: 2, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockDims }));
const mockSpeech = {
  availability: jest.fn(async () => 'available'),
  start: jest.fn(),
  stop: jest.fn(),
  cancel: jest.fn(),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
};
jest.mock('../../../../modules/nokaru-speech', () => ({
  __esModule: true,
  get default() {
    return mockSpeech;
  },
}));

function Root() {
  return (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: () => <LogBox tz="America/Los_Angeles" onSend={() => undefined} /> };

const BUTTONS = ['Log a meal from a photo', VOICE_COPY.mic, 'Log meal'];

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  resetVoice();
  useLogDraft.getState().reset();
});
afterEach(() => jest.restoreAllMocks());

async function open(width: number, fontScale: number) {
  Object.assign(mockDims, { width, fontScale });
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByRole('button', { name: VOICE_COPY.mic });
}

/** The row that holds the text field. */
const fieldRow = () => screen.getByLabelText('What did you eat?').parent!;

function eachButtonIs48() {
  for (const name of BUTTONS) {
    const style = StyleSheet.flatten(screen.getByRole('button', { name }).props.style);
    expect(style.width ?? style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.height ?? style.minHeight).toBeGreaterThanOrEqual(48);
  }
}

it('at 1.0 on the cover the three buttons sit in the field, 48 dp each', async () => {
  await open(360, 1);
  expect(screen.queryByTestId('log-box-actions')).toBeNull();
  for (const name of BUTTONS) expect(within(fieldRow()).getByRole('button', { name })).toBeOnTheScreen();
  eachButtonIs48();
});

it('at 2.0 on the cover they move to a row under the field, which keeps the whole width', async () => {
  await open(360, 2);
  const row = screen.getByTestId('log-box-actions');
  for (const name of BUTTONS) expect(within(row).getByRole('button', { name })).toBeOnTheScreen();
  // Nothing beside the text in the field: it spans the card (≈ 276 dp on a 360 dp cover, ≥ 200)
  expect(within(fieldRow()).queryAllByRole('button')).toHaveLength(0);
  expect(StyleSheet.flatten(screen.getByLabelText('What did you eat?').props.style).flex).toBe(1);
  eachButtonIs48();
});

it('on the inner screen they stay in the field, even at 2.0', async () => {
  await open(752, 2);
  expect(screen.queryByTestId('log-box-actions')).toBeNull();
  for (const name of BUTTONS) expect(within(fieldRow()).getByRole('button', { name })).toBeOnTheScreen();
});
