/**
 * The session review's "Muscles worked" card on the 360 dp cover screen (P5): at 1.0 the figure
 * sits beside the list; at large text (fontScale > 1.3) the list goes under the figure and wraps,
 * never clipped. One TalkBack stop that says the list in words.
 */
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { SessionMusclesCard } from '../SessionMuscles';
import type { WorkoutSet } from '../schema';

const mockDims = { value: { width: 360, height: 840, scale: 3, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const set = (exerciseId: string, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex: 1,
  warmup: false,
  weight: 30,
  unit: 'kg',
  reps: 10,
  done: true,
  ...o,
});
const SETS = [set('seated-row'), set('chest-press'), set('shoulder-press')];

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;

async function draw(fontScale: number, sets: WorkoutSet[] = SETS) {
  mockDims.value = { ...mockDims.value, fontScale };
  await render(
    <ThemeProvider>
      <SessionMusclesCard sets={sets} />
    </ThemeProvider>,
  );
}

it('at 1.0 the figure sits beside the list, which takes the rest of the line', async () => {
  await draw(1);
  const layout = screen.getByTestId('review-muscles-layout');
  expect(flat(layout).flexDirection).toBe('row');
  expect(layout).toContainElement(screen.getByTestId('body-figure', { includeHiddenElements: true }));
  expect(flat(screen.getByTestId('body-figure', { includeHiddenElements: true })).width).toBe(128);
  const list = screen.getByTestId('review-muscles-list');
  expect(flat(list)).toMatchObject({ flex: 1, flexShrink: 1 });
  expect(list).toHaveTextContent('Back · Chest · Front shoulders · Rear shoulders · Biceps · Triceps');
  // No line cap: the list wraps instead of clipping
  expect(list.props.numberOfLines).toBeUndefined();
});

it('at 2.0 the list goes under the figure and wraps at full width', async () => {
  await draw(2);
  const layout = screen.getByTestId('review-muscles-layout');
  expect(flat(layout).flexDirection).toBe('column');
  const list = screen.getByTestId('review-muscles-list');
  expect(flat(list).flex).toBeUndefined();
  expect(list.props.numberOfLines).toBeUndefined();
  expect(list).toHaveTextContent('Back · Chest · Front shoulders · Rear shoulders · Biceps · Triceps');
});

it('a wrapped line never starts with the dot: each "·" is glued to the name before it (QA 1 on #592)', async () => {
  await draw(1);
  const list = screen.getByTestId('review-muscles-list');
  // The list's pieces in order: a name, then (but for the last) its separator
  const pieces = (list.children as unknown as { props: { children: unknown } }[])
    .filter((c) => typeof c === 'object')
    .map((c) => String(c.props.children));
  expect(pieces[0]).toBe('Back');
  for (const piece of pieces) expect(piece.startsWith('·') || piece.startsWith(' ·')).toBe(false);
  const seps = pieces.filter((p) => p.includes('·'));
  expect(seps.length).toBe(pieces.length - seps.length - 1);
  // A no-break space before the dot, so a line can only break after it
  for (const sep of seps) expect(sep).toBe('\u00A0· ');
  expect(pieces[pieces.length - 1]).not.toContain('·');
});

it('1.3 is still beside', async () => {
  await draw(1.3);
  expect(flat(screen.getByTestId('review-muscles-layout')).flexDirection).toBe('row');
});

it('just above 1.3 it stacks', async () => {
  await draw(1.31);
  expect(flat(screen.getByTestId('review-muscles-layout')).flexDirection).toBe('column');
});

it('is one TalkBack stop that says which were mainly worked, the figure hidden', async () => {
  await draw(1);
  const card = screen.getByTestId('review-muscles');
  expect(card.props.accessible).toBe(true);
  expect(card.props.accessibilityLabel).toBe('Muscles worked: mainly Back, Chest, Front shoulders; also Rear shoulders, Biceps, Triceps');
  expect(screen.getByTestId('body-figure', { includeHiddenElements: true }).props.importantForAccessibility).toBe('no-hide-descendants');
});

it('shows nothing when no muscle was trained', async () => {
  await draw(1, [set('seated-row', { warmup: true }), set('chest-press', { done: false, reps: null }), set('my-own-lift')]);
  expect(screen.queryByTestId('review-muscles')).toBeNull();
  expect(screen.toJSON()).toBeNull();
});
