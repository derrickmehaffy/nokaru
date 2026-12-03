/**
 * Bottom buttons sit above the navigation bar on the cover (3-button navigation: a tap under the
 * bar goes Home). The frame around each scroll pads the bottom inset, so the scroll stops above
 * the bar: a button low on the screen is never under it, and the last one is reachable at the end
 * of the scroll. As setup's footer.test.tsx: a mocked 48 dp inset, then the frame's padding.
 * (Session review's case is in sessionReview.test.tsx, the walk's in walk.test.tsx, its saved
 * screen included: both need their suite's setup.)
 */
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { FirstGymStep } from '@/features/gyms/FirstGymStep';
import { Columns, GymFrame } from '@/features/gyms/ui';
import { FailedOpsSheet } from '@/features/today/FailedOpsSheet';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { questions, READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { ReadinessFlow, ReadinessGate } from '../ReadinessGate';

const NAV_BAR = 48;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: NAV_BAR } };
const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);
const padBottom = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).paddingBottom as number;
/** The button is inside the frame that clears the bar. */
const above = (frame: string, button: string) => expect(screen.getByTestId(frame)).toContainElement(screen.getByTestId(button));

let db: Db;

beforeEach(() => {
  setClock(() => Date.parse('2026-11-29T18:00:00.000Z'));
  db = createDb('memory');
  for (const k of [READINESS_KEY, STOP_SIGNS_SEEN_KEY]) Storage.removeItemSync(k);
  resetReadinessCache();
});

afterEach(() => setClock(null));

describe('readiness check', () => {
  it('every step (questions, result, stop signs) keeps its Continue above the navigation bar', async () => {
    await render(wrap(<ReadinessFlow onDone={jest.fn()} onExit={jest.fn()} />));
    expect(padBottom('readiness-frame')).toBe(NAV_BAR);
    above('readiness-frame', 'ready-submit');
    above('readiness-frame', 'ready-back');

    for (const q of questions) await fireEvent.press(screen.getByTestId(`q-${q.id}-no`));
    await fireEvent.press(screen.getByTestId('ready-submit'));
    expect(padBottom('readiness-frame')).toBe(NAV_BAR);
    above('readiness-frame', 'ready-continue');

    // QA: the stop-signs step's Continue sat under the bar, so the first tap went Home.
    await fireEvent.press(screen.getByTestId('ready-continue'));
    expect(padBottom('readiness-frame')).toBe(NAV_BAR);
    above('readiness-frame', 'ready-finish');
  });

  it('a hold result and the held screen keep their buttons above the navigation bar', async () => {
    setReadiness({ tier: 'hold', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    await render(wrap(<ReadinessGate onExit={jest.fn()}>{null}</ReadinessGate>));
    expect(padBottom('readiness-frame')).toBe(NAV_BAR);
    above('readiness-frame', 'ready-redo');
    above('readiness-frame', 'ready-held-back');
  });
});

it('"Where do you train?": Skip and Continue are above the navigation bar', async () => {
  await render(wrap(<FirstGymStep db={db} onDone={jest.fn()} />));
  expect(padBottom('first-gym')).toBe(NAV_BAR);
  above('first-gym', 'first-gym-continue');
  above('first-gym', 'first-gym-skip');
  // The scroll content no longer adds the inset itself (it would count it twice).
  expect(StyleSheet.flatten(screen.getByTestId('first-gym-scroll').props.contentContainerStyle).paddingBottom).toBe(48);
});

it("Today's couldn't-sync sheet clears the navigation bar", async () => {
  // The sheet reads the outbox live, so it needs a change source (as sessionReview.test.tsx).
  const mem = createMemoryDb();
  setDbChangeSource(memoryChangeSource(mem));
  const view = await render(wrap(<FailedOpsSheet db={mem} visible onClose={jest.fn()} />));
  expect(padBottom('failed-ops-sheet')).toBe(NAV_BAR + 20);
  await view.unmount();
  setDbChangeSource(null);
});

describe('the gym screens\' frame (GymFrame, Columns): the frame clears the navigation bar, not the scroll content', () => {
  const button = <Text testID="frame-button">Save</Text>;

  it('one column: the frame pads the inset, the scroll content only its own 32', async () => {
    await render(wrap(<GymFrame title="Gym" embedded={false} testID="frame-column">{button}</GymFrame>));
    expect(padBottom('gym-frame-content')).toBe(NAV_BAR);
    above('gym-frame-content', 'frame-button');
    expect(StyleSheet.flatten(screen.getByTestId('gym-frame-scroll').props.contentContainerStyle).paddingBottom).toBe(32);
  });

  it('two columns (600 dp and up): each column scrolls above the bar, without counting the inset again', async () => {
    await render(
      wrap(
        <GymFrame title="Gym" embedded twoColumn>
          <Columns wide left={button} right={<Text testID="frame-right">Preview</Text>} />
        </GymFrame>,
      ),
    );
    expect(padBottom('gym-frame-content')).toBe(NAV_BAR);
    above('gym-frame-content', 'frame-button');
    above('gym-frame-content', 'frame-right');
    // Each column's scroll: the nearest ancestor with scroll content
    for (const id of ['frame-button', 'frame-right']) {
      let el = screen.getByTestId(id).parent;
      while (el && el.props.contentContainerStyle === undefined) el = el.parent;
      expect(StyleSheet.flatten(el!.props.contentContainerStyle).paddingBottom).toBe(32);
    }
  });
});
