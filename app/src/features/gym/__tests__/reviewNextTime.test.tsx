/**
 * The session review's "Next time" line (PM stretch item, §1): the gym day's own hint (hint.ts),
 * with the reviewed session as "last time" and the most recent earlier session's top as the
 * earlier top. Read-only. A swap has its own history; no line without a done working set.
 */
import { Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { hintFor, nextTimeText } from '../progress';
import { nextTimeLines } from '../reviewNextTime';
import type { WorkoutSet } from '../schema';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 12,
  done: true,
  ...o,
});
const row = (i: number, sets: WorkoutSet[]) => ({ clientId: `s${i}`, startedAt: `2026-11-0${i}T18:00:00.000Z`, sequenceNo: i, sets });

describe('nextTimeLines', () => {
  it("12 on every working set adds the machine's increment, as the gym day says it", () => {
    const s = row(2, [set('leg-press', 0, { warmup: true, weight: 45 }), set('leg-press', 1), set('leg-press', 2)]);
    expect(nextTimeLines(s, [row(1, [set('leg-press', 1, { weight: 85 })]), s]).get('leg-press')?.text).toBe('Next time: try 95 lb');
  });

  it('is exactly the gym day card\'s line for the same history (same rule, same words)', () => {
    const sets = [set('leg-press', 1, { reps: 10 }), set('leg-press', 2, { reps: 9 })];
    const s = row(3, sets);
    const line = nextTimeLines(s, [row(2, [set('leg-press', 1, { weight: 100 })]), s]).get('leg-press')?.text;
    const card = nextTimeText(hintFor({ weight: 90, unit: 'lb', reps: [10, 9], sequenceNo: 3, sets, previousTop: { weight: 100, unit: 'lb' } }, 'leg-press'), 'leg-press');
    expect(line).toBe(card);
    expect(line).toMatch(/^Next time: /);
  });

  it('only earlier sessions give the earlier top; a later one never does', () => {
    const sets = [set('leg-press', 1, { reps: 10 })];
    const s = row(2, sets);
    const withLater = nextTimeLines(s, [s, row(3, [set('leg-press', 1, { weight: 200 })])]).get('leg-press');
    const alone = nextTimeLines(s, [s]).get('leg-press');
    expect(withLater).toEqual(alone);
  });

  it('a swap has its own line, keyed by the swap; bodyweight uses its own words; nothing without a done working set', () => {
    const s = row(1, [
      set('leg-press', 1, { swapId: 'goblet-squat', weight: 30 }),
      set('chest-press', 1, { swapId: 'incline-pushup', weight: 0, reps: 8 }),
      set('seated-row', 1, { done: false, reps: null }),
      set('lat-pulldown', 0, { warmup: true }),
    ]);
    const lines = nextTimeLines(s, [s]);
    expect([...lines.keys()].sort()).toEqual(['goblet-squat', 'incline-pushup']);
    expect(lines.get('incline-pushup')?.text).toBe('Next time: aim for 12 on every set');
    // Its own rep range (to 15), as the gym day says it for the goblet squat
    expect(lines.get('goblet-squat')?.text).toBe('Next time: same weight, aim for 15 reps');
  });
});

// File-level hooks: they run after the testing library's own unmount
let db: Db;
beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T18:00:00.000Z'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('in the review', () => {
  it('each lift with a done set gets its "Next time" line, read aloud; a lift not done gets none', async () => {
    saveSession(db, {
      clientId: 'f1000000-0000-4000-8000-000000000001',
      localDate: '2026-11-25',
      startedAt: '2026-11-25T18:00:00.000Z',
      endedAt: '2026-11-25T18:45:00.000Z',
      sequenceNo: 1,
      sets: [set('leg-press', 1), set('leg-press', 2), set('chest-press', 1, { done: false, reps: null })],
      cardio: [],
      gymId: null,
    });
    await renderRouter(
      {
        _layout: () => (
          <ThemeProvider>
            <DbProvider db={db}>
              <Stack screenOptions={{ headerShown: false }} />
            </DbProvider>
          </ThemeProvider>
        ),
        'history/session/[clientId]': SessionReviewRoute,
      },
      { initialUrl: '/history/session/f1000000-0000-4000-8000-000000000001' },
    );
    const line = await screen.findByTestId('review-next-leg-press');
    expect(line).toHaveTextContent(/Next time: try 95 lb$/);
    // Spoken with the unit in words (as the card speaks it; #221's catch-all)
    expect(line.props.accessibilityLabel).toBe('Next time: try 95 pounds');
    expect(screen.queryByTestId('review-next-chest-press')).toBeNull();
  });
});
