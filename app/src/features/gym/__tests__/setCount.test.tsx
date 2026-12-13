/**
 * One set count everywhere (PM on #227): Move's recent sessions, the session review and History
 * count done working sets; the warm-up set never counts. Before, Move said 3 for a session the
 * review and History called 2.
 */
import { render, screen } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { MoveSummary } from '../MoveSummary';
import { buildReview, historyRowText } from '../review';
import { sessionById } from '../reviewData';
import { doneWorkingSets } from '../setCount';
import type { WorkoutSet } from '../schema';

const set = (setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId: 'leg-press',
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});
// A warm-up, two done working sets and one not done: 2 sets
const SETS = [set(0, { warmup: true, weight: 45 }), set(1), set(2), set(3, { done: false, reps: null })];

let db: Db;
beforeEach(() => {
  setClock(() => Date.parse('2026-11-30T20:00:00.000Z'));
  db = createDb('memory');
});
afterEach(() => setClock(null));

it('counts done working sets only', () => {
  expect(doneWorkingSets(SETS)).toBe(2);
  expect(doneWorkingSets([])).toBe(0);
  expect(doneWorkingSets([set(0, { warmup: true })])).toBe(0);
});

it("Move's recent row, the review's totals and History's row all say 2 sets for the same session", async () => {
  const row = saveSession(db, {
    clientId: 'c1000000-0000-4000-8000-000000000001',
    localDate: '2026-11-30',
    startedAt: '2026-11-30T19:00:00.000Z',
    endedAt: '2026-11-30T19:40:00.000Z',
    sequenceNo: 1,
    sets: SETS,
    cardio: [],
    gymId: null,
  });
  const review = buildReview(sessionById(db, row.clientId)!);
  expect(review.totals.setsDone).toBe(2);
  expect(historyRowText(review)).toBe('Gym session · 40 min · 2 sets');
  await render(
    <ThemeProvider>
      <MoveSummary db={db} onStart={() => undefined} />
    </ThemeProvider>,
  );
  expect(screen.getByTestId('move-recent-row')).toHaveTextContent(/Full body · Week 1 .*2 sets/);
});
