/**
 * #950: a set's effort and tag in the draft. Only a done working set is rated; the same pick again
 * clears it; unticking a set clears its effort; never on a warm-up; the chips go under the lift's
 * last ticked working set.
 */
import { toggleSetDone, type DraftSet } from '../draft';
import { effortRow, withSetEffort, withSetTag } from '../setEffort';

const T = 1_800_000_000_000;
const rows = (): DraftSet[] => [
  { setIndex: 1, warmup: true, reps: 8, done: true, doneAt: T },
  { setIndex: 1, warmup: false, reps: 10, done: true, doneAt: T + 1 },
  { setIndex: 2, warmup: false, reps: 10, done: true, doneAt: T + 2 },
  { setIndex: 3, warmup: false, reps: 10, done: false },
];

it('the chips go under the last ticked working set (never a warm-up); -1 with none', () => {
  expect(effortRow(rows())).toBe(2);
  expect(effortRow(rows().map((s) => ({ ...s, done: false, doneAt: undefined })))).toBe(-1);
  expect(effortRow([{ setIndex: 1, warmup: true, reps: 8, done: true, doneAt: T }])).toBe(-1);
});

it('a done working set takes an effort; the same one again clears it; a warm-up or an undone set never', () => {
  let s = withSetEffort(rows(), 2, 'hard');
  expect(s[2]!.effort).toBe('hard');
  s = withSetEffort(s, 2, 'hard');
  expect(s[2]).not.toHaveProperty('effort');
  expect(withSetEffort(rows(), 0, 'easy')[0]).not.toHaveProperty('effort');
  expect(withSetEffort(rows(), 3, 'easy')[3]).not.toHaveProperty('effort');
});

it('unticking a set clears its effort (effort is only on a done set)', () => {
  const rated = withSetEffort(rows(), 2, 'ok');
  expect(toggleSetDone(rated, 2, T + 3)[2]).not.toHaveProperty('effort');
});

it('tags: one at a time, the same again clears, never on a warm-up', () => {
  let s = withSetTag(rows(), 2, 'drop');
  expect(s[2]!.tag).toBe('drop');
  s = withSetTag(s, 2, 'failure');
  expect(s[2]!.tag).toBe('failure');
  s = withSetTag(s, 2, 'failure');
  expect(s[2]).not.toHaveProperty('tag');
  expect(withSetTag(rows(), 0, 'drop')[0]).not.toHaveProperty('tag');
});
