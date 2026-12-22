/**
 * Eased sets on the phone (eased-sets.md, #1003 part 1): a lighter working set is stored and saved as
 * `eased`, sent only to a server that keeps it (easedSets), and skipped by "last time", personal
 * bests, the lift chart's e1RM and an assisted lift's least help. Synthetic data.
 */
import { SLOTS } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import { pushData } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { liftSeries } from '@/features/progress/lifts';
import { lastWeights, saveSession, type SessionDraftInput } from '../data';
import { createDraft, loadDraft, saveDraft, toSessionInput, DRAFT_KEY, type GymDraft } from '../draft';
import type { SlotId } from '../library';
import { personalBests } from '../personalBest';
import { lastGroups } from '../progress';
import type { WorkoutSet } from '../schema';
import { isProgressSet } from '../setCount';
import Storage from 'expo-sqlite/kv-store';

const UUID = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 100,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});
function session(seq: number, sets: WorkoutSet[]): SessionDraftInput {
  const day = String(10 + seq).padStart(2, '0');
  return {
    clientId: UUID(seq),
    localDate: `2026-11-${day}`,
    startedAt: `2026-11-${day}T18:00:00.000Z`,
    endedAt: `2026-11-${day}T18:50:00.000Z`,
    sequenceNo: seq,
    sets,
    cardio: [{ kind: 'warmup', minutes: 5 }],
  };
}

afterEach(() => resetAppConfig());

describe('the rule', () => {
  it('a progress set is done, not a warm-up and not eased', () => {
    expect(isProgressSet({ done: true, warmup: false })).toBe(true);
    expect(isProgressSet({ done: true, warmup: false, eased: true })).toBe(false);
    expect(isProgressSet({ done: true, warmup: true })).toBe(false);
    expect(isProgressSet({ done: false, warmup: false })).toBe(false);
  });
});

describe('"last time" skips eased sets (eased-sets.md §3)', () => {
  it('a session whose working sets were all eased is skipped: last time is the one before', () => {
    const db = createMemoryDb();
    saveSession(db, session(1, [set('leg-press', 1, { weight: 100, reps: 12 }), set('leg-press', 2, { weight: 100, reps: 11 })]));
    saveSession(db, session(2, [set('leg-press', 1, { weight: 90, eased: true }), set('leg-press', 2, { weight: 90, eased: true })]));
    expect(lastWeights(db)['leg-press']).toMatchObject({ weight: 100, reps: [12, 11], sequenceNo: 1 });
  });

  it('a mixed session: its weight and reps from the sets that aren\'t eased', () => {
    const db = createMemoryDb();
    saveSession(db, session(1, [set('leg-press', 1, { weight: 110, reps: 6, eased: true }), set('leg-press', 2, { weight: 100, reps: 9 })]));
    const last = lastWeights(db)['leg-press'];
    expect(last).toMatchObject({ weight: 100, reps: [9] });
    expect(lastGroups(last)).toEqual([{ weight: 100, unit: 'lb', reps: [9] }]);
  });
});

describe('bests and the chart skip eased sets', () => {
  it('an eased set is never a personal best', () => {
    const rows = [
      { clientId: 'a', startedAt: '2026-11-11T18:00:00.000Z', sequenceNo: 1, sets: [set('leg-press', 1, { weight: 100 })] },
      { clientId: 'b', startedAt: '2026-11-12T18:00:00.000Z', sequenceNo: 2, sets: [set('leg-press', 1, { weight: 150, eased: true })] },
      { clientId: 'c', startedAt: '2026-11-13T18:00:00.000Z', sequenceNo: 3, sets: [set('leg-press', 1, { weight: 120 })] },
    ];
    const pbs = personalBests(rows);
    expect(pbs.get('b')).toBeUndefined();
    expect(pbs.get('c')?.has('leg-press')).toBe(true);
  });

  it('the lift chart: no point from an all-eased session, no e1RM from an eased set; an assisted lift\'s least help ignores one', () => {
    let n = 0;
    const row = (localDate: string, sets: WorkoutSet[]) => ({ localDate, sequenceNo: ++n, startedAt: `${localDate}T18:00:00.000Z`, sets });
    const [leg] = liftSeries(
      [
        row('2026-11-11', [set('leg-press', 1, { weight: 100, reps: 10 })]),
        row('2026-11-12', [set('leg-press', 1, { weight: 90, reps: 10, eased: true })]),
        row('2026-11-13', [set('leg-press', 1, { weight: 100, reps: 8 }), set('leg-press', 2, { weight: 140, reps: 10, eased: true })]),
      ],
      'lb',
    );
    expect(leg.points.map((p) => p.localDate)).toEqual(['2026-11-11', '2026-11-13']);
    expect(leg.points[1].weight).toBe(100);
    // 100 × 8 (the eased 140 × 10 would be 186.7), to one decimal as the chart keeps it
    expect(leg.points[1].e1rm).toBeCloseTo(126.7, 1);
    const assisted = liftSeries([row('2026-11-14', [set('assisted-pullup', 1, { weight: 40 }), set('assisted-pullup', 2, { weight: 10, eased: true })])], 'lb');
    expect(assisted[0].points[0].weight).toBe(40);
  });
});

describe('saving and sending', () => {
  const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
  const fresh = (): GymDraft =>
    createDraft({ clientId: UUID(9), sequenceNo: 1, localDate: '2026-11-29', now: Date.parse('2026-11-29T18:00:00.000Z'), gym: null, lastUsed: NO_LAST_USED, last: {} });

  it('an eased working set saves as eased; a warm-up never does', () => {
    const d = fresh();
    const sets = d.exercises['leg-press'].sets.map((s) => ({ ...s, eased: true as const }));
    const out = toSessionInput({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: '90', sets } } }, Date.parse('2026-11-29T18:30:00.000Z'));
    const mine = out.sets.filter((s) => s.exerciseId === 'leg-press');
    expect(mine.filter((s) => !s.warmup).every((s) => s.eased === true)).toBe(true);
    expect(mine.filter((s) => s.warmup).every((s) => !('eased' in s))).toBe(true);
  });

  it('a stored draft keeps a set\'s eased, and drops a bad value', () => {
    const d = fresh();
    const sets = d.exercises['leg-press'].sets.map((s, i) => (i === 0 ? { ...s, eased: 'yes' as never } : { ...s, eased: true as const }));
    saveDraft({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], sets } } });
    const back = loadDraft()!.exercises['leg-press'].sets;
    expect('eased' in back[0]).toBe(false);
    expect(back.slice(1).every((s) => s.eased === true)).toBe(true);
    Storage.removeItemSync(DRAFT_KEY);
  });

  it('pushData sends eased only to a server with easedSets', () => {
    const body = { sets: [set('leg-press', 1, { eased: true }), set('leg-press', 2)] };
    expect((pushData('workout_sessions', body).sets as WorkoutSet[]).some((s) => 'eased' in s)).toBe(false);
    useAppConfig.setState({ easedSets: true });
    expect((pushData('workout_sessions', body).sets as WorkoutSet[])[0].eased).toBe(true);
  });
});
