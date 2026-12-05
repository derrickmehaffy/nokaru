/**
 * The edit's set rows on the 360 dp cover (#544 follow-up): at 1.0 each row's ⋯ wrapped onto its own
 * line (the row was ~116 dp). The ⋯ now sits in the label's column, as the gym day's warm-up row:
 * a weighted set's weight target opens its sheet with the ⋯ actions under the weight; a set with no
 * weight has its label as the ⋯ target. Every action stays reachable at 2.0.
 *
 * Jest has no layout engine: what decides a line is checked through the row's targets and styles
 * (as coverLayout.test.tsx). The row's budget at 1.0 on the cover: 360 − 2×16 (list) − 2×12 (card) −
 * 4 − 8 (row) = 292 dp for the label's column (60 at least), the reps stepper (56 + 4 + 40 + 4 + 56)
 * and the tick (56), with 4 dp gaps: 284. A fourth 48 dp target (the old ⋯) made it 336, two lines.
 */
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { eq } from 'drizzle-orm';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { exerciseInfo } from '../library';
import { workoutSessions, type WorkoutSet } from '../schema';
import { SessionEdit } from '../SessionEdit';
import { labelSlop } from '../SetRowParts';

const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const S1 = 'b4000000-0000-4000-8000-000000000011';
const [A] = SLOTS;
const BW = 'box-squat-bw'; // a bodyweight variant: no weight on its rows
const NAME_BW = exerciseInfo(BW)!.name;

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  doneAt: '2026-11-26T02:20:00.000Z',
  hr: null,
  ...o,
});
// A (weighted): a warm-up (o0), Set 1 (o1), Set 2 (o2); the bodyweight lift: Set 1 (o3), Set 2 (o4)
const SETS: WorkoutSet[] = [
  set(A, 0, { warmup: true, weight: 45 }),
  set(A, 1),
  set(A, 2, { weight: 102.5 }),
  set(SLOTS[1], 1, { swapId: BW, weight: 0 }),
  set(SLOTS[1], 2, { swapId: BW, weight: 0 }),
];

let db: Db;
beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  db = createDb('memory');
  saveSession(db, {
    clientId: S1,
    localDate: '2026-11-25',
    startedAt: '2026-11-25T18:02:00.000-08:00',
    endedAt: '2026-11-26T02:54:00.000Z',
    sequenceNo: 4,
    sets: SETS,
    cardio: [],
    gymId: null,
  });
});

async function renderEdit() {
  const row = db.select().from(workoutSessions).where(eq(workoutSessions.clientId, S1)).get()!;
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 48 } }}>
      <ThemeProvider>
        <SessionEdit db={db} row={row} eyebrow="Tue" onClose={() => undefined} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

/** The row's own targets: its buttons, found by role (the ⋯ was a fourth, on its own line at 1.0). */
const targets = (key: string) => within(screen.getByTestId(`edit-set-${key}`)).getAllByRole('button');
const flat = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

describe('the cover at 1.0: one line per set, the ⋯ in the label’s column', () => {
  it('a weighted set: the weight target, − / +, the tick, and no ⋯ target of its own', async () => {
    await renderEdit();
    for (const key of ['o0', 'o1', 'o2']) {
      expect(targets(key).map((b) => b.props.testID ?? b.props.accessibilityLabel)).toHaveLength(4);
      expect(screen.queryByTestId(`edit-more-${key}`)).toBeNull();
      // The ⋯ is drawn inside the weight target, in the label's column at the row's height
      const weight = screen.getByTestId(`row-weight-edit-${key}`);
      expect(within(weight).getByTestId(`row-weight-more-edit-${key}`, { includeHiddenElements: true })).toBeTruthy();
      expect(flat(`row-weight-edit-${key}`)).toMatchObject({ flex: 1, minWidth: 60, minHeight: 48, alignSelf: 'stretch' });
    }
    // A long weight keeps its line; the ⋯ wraps under it inside the column, never adding a row line
    const value = screen.getByTestId('row-weight-value-edit-o2');
    expect(value).toHaveTextContent('102.5 lb');
    let line = value.parent;
    while (line && StyleSheet.flatten(line.props.style)?.flexWrap !== 'wrap') line = line.parent;
    expect(StyleSheet.flatten(line!.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(within(screen.getByTestId('row-weight-edit-o2')).getByTestId('row-weight-value-edit-o2')).toBe(value);
  });

  it('a set with no weight: its label is the ⋯ target (48 dp, the label’s column), − / +, the tick', async () => {
    await renderEdit();
    for (const key of ['o3', 'o4']) {
      expect(targets(key)).toHaveLength(4);
      const more = screen.getByTestId(`edit-more-${key}`);
      expect(within(more).getByTestId(`set-label-edit-${key}`)).toBeTruthy();
      expect(flat(`edit-more-${key}`)).toMatchObject({ flex: 1, minWidth: 60, minHeight: 48, alignSelf: 'stretch' });
      expect(more.props.hitSlop).toBeUndefined();
    }
  });

  it('spoken: a button with "more options"', async () => {
    await renderEdit();
    const more = screen.getByTestId('edit-more-o3');
    expect(more.props.accessibilityRole).toBe('button');
    expect(more.props.accessibilityLabel).toBe(`${NAME_BW}, Set 1, more options`);
    const weight = screen.getByTestId('row-weight-edit-o1');
    expect(weight.props.accessibilityRole).toBe('button');
    expect(weight.props.accessibilityLabel).toBe('Set 1, 90 pounds, change weight, more options');
    expect(screen.getByTestId('row-weight-edit-o0').props.accessibilityLabel).toBe('Warm-up 1, 45 pounds, change weight, more options');
  });
});

describe('at 2.0 every action is still reachable', () => {
  beforeEach(() => setDims({ fontScale: 2 }));

  it('a set with no weight: the label is its own line, the ⋯ after the word, a measured slop to 48 dp', async () => {
    await renderEdit();
    const more = screen.getByTestId('edit-more-o3');
    expect(flat('edit-more-o3')).toMatchObject({ width: '100%', flexDirection: 'row' });
    expect(more.props.hitSlop).toEqual(labelSlop(null));
    await act(async () => fireEvent(more, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 280, height: 30 } } }));
    expect(screen.getByTestId('edit-more-o3').props.hitSlop).toEqual({ top: 10, bottom: 10 });
    await fireEvent.press(screen.getByTestId('edit-more-o3'));
    expect(screen.getByTestId('edit-kind-o3')).toBeOnTheScreen();
    expect(screen.getByTestId('edit-remove-o3')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('edit-menu-close'));
    expect(within(screen.getByTestId('edit-set-o3')).getByLabelText('Set 1 reps up')).toBeOnTheScreen();
  });

  it('a weighted set: the weight target opens its sheet with the ⋯ actions under the weight', async () => {
    await renderEdit();
    await fireEvent.press(screen.getByTestId('row-weight-edit-o1'));
    const sheet = screen.getByTestId('set-weight-sheet-body');
    expect(within(sheet).getByTestId('set-weight-sheet-field')).toBeTruthy();
    expect(within(sheet).getByTestId('edit-kind-o1').props.accessibilityLabel).toBe('Make it a warm-up');
    await fireEvent.press(within(sheet).getByTestId('edit-kind-o1'));
    // One tap, one action: the sheet closes and the set is a warm-up
    expect(screen.queryByTestId('set-weight-sheet')).toBeNull();
    expect(screen.getByTestId('row-weight-edit-o1').props.accessibilityLabel).toBe('Warm-up 2, 90 pounds, change weight, more options');
  });
});
