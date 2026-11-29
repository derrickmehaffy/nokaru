import fs from 'node:fs';
import path from 'node:path';

import { EQUIPMENT_DATA, EXERCISE_LIBRARY, SLOTS } from '@nokaru/shared';
import { copy, stopSignKeys } from '../copy';
import {
  candidatesFor,
  exerciseInfo,
  FINISHER_MINUTES,
  READINESS,
  rirFor,
  SLOT_EXERCISES,
  STOP_SIGN_IDS,
  WARMUP_MINUTES,
} from '../library';

describe('exercise library', () => {
  it('SLOTS from @nokaru/shared match the library\'s 6 strength exercises in program order', () => {
    const strength = EXERCISE_LIBRARY.program.order.filter((id) => (SLOTS as readonly string[]).includes(id));
    expect(SLOTS).toEqual([
      'leg-press',
      'chest-press',
      'seated-row',
      'lat-pulldown',
      'seated-leg-curl',
      'shoulder-press',
    ]);
    expect(strength).toEqual(SLOTS);
    expect(EXERCISE_LIBRARY.exercises.map((e) => e.id)).toEqual(SLOTS);
    expect(SLOT_EXERCISES.map((e) => e.id)).toEqual(SLOTS);
    expect(SLOT_EXERCISES.every((e) => e.isMain && e.slot === e.id)).toBe(true);
  });

  it('every slot candidate resolves with exerciseInfo, with a name, cues and an imageId', () => {
    for (const slot of SLOTS) {
      for (const id of EQUIPMENT_DATA.slotCandidates[slot]) {
        const info = exerciseInfo(id);
        expect(info).not.toBeNull();
        expect(info!.slot).toBe(slot);
        expect(info!.name.length).toBeGreaterThan(0);
        expect(info!.cues.length).toBeGreaterThan(0);
        expect(info!.imageId.length).toBeGreaterThan(0);
        expect(info!.repRange).toEqual([10, 12]);
      }
    }
    expect(exerciseInfo('deadlift')).toBeNull();
  });

  it('exerciseInfo of a swap reports its slot and isMain false', () => {
    const swap = exerciseInfo('goblet-squat')!;
    expect(swap).toMatchObject({ id: 'goblet-squat', slot: 'leg-press', isMain: false, name: 'Goblet squat to a bench' });
    // A swap inherits its slot's rep range and warm-up set.
    expect(swap.warmupSet).toBe(exerciseInfo('leg-press')!.warmupSet);
    expect(swap.reason).toBe('Machine busy or missing');
    expect(exerciseInfo('leg-press')).toMatchObject({ slot: 'leg-press', isMain: true, reason: null });
  });

  it('candidatesFor equals EQUIPMENT_DATA.slotCandidates for every slot', () => {
    for (const slot of SLOTS) {
      expect(candidatesFor(slot).map((e) => e.id)).toEqual(EQUIPMENT_DATA.slotCandidates[slot]);
      // The same as the library's main exercise and its swaps, in library order (the swap sheet's list).
      const main = EXERCISE_LIBRARY.exercises.find((e) => e.id === slot)!;
      expect(candidatesFor(slot).map((e) => e.id)).toEqual([main.id, ...main.swaps.map((s) => s.id)]);
    }
  });

  it('rirFor is "3-4" in week 1 and "2-3" from week 2', () => {
    expect(rirFor(1)).toBe('3-4');
    for (const w of [2, 3, 12]) expect(rirFor(w)).toBe('2-3');
  });

  it('the warm-up is 5 minutes and the finisher 10', () => {
    expect(WARMUP_MINUTES).toBe(5);
    expect(FINISHER_MINUTES).toBe(10);
  });

  it('readiness describes our own check (Option C) and links the PAR-Q+ only as "learn more"', () => {
    expect(READINESS.tool).toMatch(/^Quick readiness check/);
    expect(READINESS.tool).toMatch(/Not the PAR-Q\+/);
    expect(READINESS.learnMore).toBe('https://eparmedx.com');
  });

  it('maps every library stop-sign id to copy', () => {
    const used = new Set<string>([
      ...EXERCISE_LIBRARY.exercises.flatMap((e) => e.stopSigns),
      ...EXERCISE_LIBRARY.cardio.flatMap((c) => c.stopSigns),
    ]);
    for (const id of used) expect(STOP_SIGN_IDS).toContain(id);
    for (const id of STOP_SIGN_IDS) expect(stopSignKeys[id]?.length).toBeGreaterThan(0);
  });

  it('copy is calm: no exclamation marks', () => {
    for (const v of Object.values(copy)) expect(v).not.toMatch(/!/);
  });

  it('no app copy of the library remains', () => {
    const gym = path.join(__dirname, '..');
    expect(fs.existsSync(path.join(gym, 'library.json'))).toBe(false);
    expect(fs.existsSync(path.join(gym, 'library.schema.ts'))).toBe(false);
  });
});
