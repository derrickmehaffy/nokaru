/**
 * The plan preview and the preset cards' plan lines (task D3; brief §1.4, §2.1). Both come
 * from the shared selectExercise / selectCardio, never from a local copy of the rules.
 */
import { PRESETS, PRESET_IDS } from '@nokaru/shared';

import { planLine, planLineKey, previewFor } from '../preview';

describe('plan preview', () => {
  it("plan lines match the brief's table for the 5 presets", () => {
    expect(Object.fromEntries(PRESET_IDS.map((id) => [id, planLine(PRESETS[id])]))).toEqual({
      'big-box': 'All 6 lifts on their usual machines',
      hotel: 'All 6 lifts, using dumbbell versions',
      'home-dumbbells': 'All 6 lifts, using dumbbell versions',
      bodyweight: '3 of 6 lifts; the rest are skipped',
      'bodyweight-bands': 'All 6 lifts, using bodyweight and bands',
    });
  });

  it('previewFor(PRESETS.hotel) picks goblet squat, not leg press', () => {
    const p = previewFor(PRESETS.hotel);
    const legs = p.slots.find((s) => s.slot === 'leg-press')!;
    expect(legs.selection).toEqual({ exercise: 'goblet-squat', status: 'swap' });
    expect(p.slots.map((s) => s.slot)).toEqual([
      'leg-press',
      'chest-press',
      'seated-row',
      'lat-pulldown',
      'seated-leg-curl',
      'shoulder-press',
    ]);
    expect(p.onMachine).toBe(0);
    expect(p.possible).toBe(6);
    // Equipment data 1.4: the treadmill before the bike
    expect(p.warmup).toEqual({ equipment: 'treadmill' });
    expect(p.finisher).toEqual({ equipment: 'treadmill' });
    expect(p.inclineWalk).toEqual({ equipment: 'treadmill', maxInclinePct: 8 });
  });

  it('big-box is all on the machine; bodyweight skips 3 and has no incline walk', () => {
    expect(previewFor(PRESETS['big-box'])).toMatchObject({ onMachine: 6, possible: 6 });
    const bw = previewFor(PRESETS.bodyweight);
    expect(bw).toMatchObject({ onMachine: 0, possible: 3 });
    expect(bw.slots.filter((s) => s.selection.status === 'skip')).toHaveLength(3);
    expect(bw.warmup).toEqual({ equipment: 'brisk-walk-or-march' });
    expect(bw.inclineWalk).toEqual({ equipment: null, status: 'unavailable' });
  });

  it('a big-box gym without a leg press is mixed, not "dumbbell versions"', () => {
    const { 'leg-press': _gone, ...rest } = PRESETS['big-box'];
    const p = previewFor(rest);
    expect(p.onMachine).toBe(5);
    expect(planLineKey(p)).toBe('equip.plan.mixed');
    expect(planLine(rest)).toBe('All 6 lifts, some using other equipment');
  });

  it('no possible lift reads "None of the 6 lifts are possible here", never "0 of 6"', () => {
    const skip = { exercise: null, status: 'skip', copyKey: 'lift.swap.none' } as const;
    const p = { ...previewFor(PRESETS.bodyweight), possible: 0, onMachine: 0 };
    p.slots = p.slots.map((s) => ({ ...s, selection: skip }));
    expect(planLineKey(p)).toBe('equip.plan.none');
  });
});
