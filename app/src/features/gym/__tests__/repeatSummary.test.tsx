/**
 * A repeat's summary after saving (QA 1 on #794): the plan lifts the repeated session didn't do were
 * never in the repeat, so they aren't "skipped"; a lift skipped today still is. The cover, 360 dp.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { createDraft, createRepeatDraft, DRAFT_KEY, saveDraft, toSessionInput, type GymDraft, type RepeatSource } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import type { SlotId } from '../library';
import { ONE_PAGE_KEY, resetOnePageCache } from '../onePage';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

const draftAt = (seq: number, clientId: string): GymDraft =>
  createDraft({ clientId, sequenceNo: seq, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  resetOnePageCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
});

const openDay = async () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} canAddLift />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

/** A saved session 2 that did the leg press only (with a warm-up), as a repeat source. */
const source = (): RepeatSource => {
  let d = draftAt(2, 'c0000000-0000-4000-8000-0000000000f2');
  d = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: '100', sets: d.exercises['leg-press'].sets.map((s) => ({ ...s, done: true, doneAt: T - 86_400_000 })) } } };
  const input = toSessionInput(d, T - 86_000_000);
  return { clientId: input.clientId, sequenceNo: 2, localDate: '2026-11-28', sets: input.sets };
};
/** The repeat with every set ticked, as saved by Finish. */
const repeatDone = (): GymDraft => {
  const d = createRepeatDraft({ source: source(), fill: 'same', clientId: 'c0000000-0000-4000-8000-0000000000f3', sequenceNo: 2, localDate: '2026-11-29', now: T, gym: null, last: {} });
  const x = d.exercises['leg-press'];
  return { ...d, exercises: { ...d.exercises, 'leg-press': { ...x, sets: x.sets.map((s) => ({ ...s, done: true, doneAt: T + 60_000 })) } } };
};

describe("a repeat's summary (QA 1 on #794)", () => {
  it('the lifts the repeat left out are not counted as skipped', async () => {
    saveDraft(repeatDone());
    await openDay();
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(await screen.findByTestId('gym-summary')).toBeTruthy();
    expect(screen.queryByTestId('summary-skipped')).toBeNull();
  });

  it('a plan session with a lift skipped today still says so', async () => {
    const d = draftAt(4, 'c0000000-0000-4000-8000-0000000000f4');
    const done = (slot: SlotId) => ({ ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true, doneAt: T + 60_000 })) });
    const ex = { ...d.exercises };
    for (const slot of SLOTS as readonly SlotId[]) ex[slot] = done(slot);
    ex['seated-leg-curl'] = { ...ex['seated-leg-curl'], exercise: null, status: 'allBusy', sets: [], skippedForSession: true };
    saveDraft({ ...d, exercises: ex });
    await openDay();
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(await screen.findByTestId('summary-skipped')).toHaveTextContent('1', { exact: false });
  });
});
