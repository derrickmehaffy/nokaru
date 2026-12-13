/**
 * The muscles one session trained (P5, muscle-map.md §3): done working sets only, a swap under its
 * own mapping, primary over secondary, unmapped ids and cardio left out, and the list's order.
 */
import { muscleMapFor } from '@nokaru/shared';

import { hasMuscles, musclesLine, musclesSpoken, sessionMuscles } from '../sessionMuscles';
import type { WorkoutSet } from '../schema';

const set = (exerciseId: string, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex: 1,
  warmup: false,
  weight: 40,
  unit: 'kg',
  reps: 10,
  done: true,
  ...o,
});

it('reads the shared library mapping (the fixtures below rely on it)', () => {
  expect(muscleMapFor('seated-row')).toEqual({ primary: ['back'], secondary: ['rear_shoulders', 'biceps'] });
  expect(muscleMapFor('chest-press')).toEqual({ primary: ['chest'], secondary: ['front_shoulders', 'triceps'] });
  expect(muscleMapFor('db-pullover')).toEqual({ primary: ['back'], secondary: ['chest'] });
});

it('counts done working sets only: warm-ups and undone sets are skipped', () => {
  expect(sessionMuscles([set('seated-row', { warmup: true }), set('chest-press', { done: false, reps: null })])).toEqual({ primary: [], secondary: [] });
  expect(sessionMuscles([set('seated-row', { warmup: true }), set('chest-press')])).toEqual({
    primary: ['chest'],
    secondary: ['front_shoulders', 'triceps'],
  });
});

it('a swapped set counts under the swap’s own mapping, not the main exercise’s', () => {
  // lat-pulldown (back; biceps, rear shoulders) swapped for the pullover (back; chest)
  expect(sessionMuscles([set('lat-pulldown', { swapId: 'db-pullover' })])).toEqual({ primary: ['back'], secondary: ['chest'] });
  // seated-leg-curl (hamstrings) swapped for the glute bridge (glutes; hamstrings)
  expect(sessionMuscles([set('seated-leg-curl', { swapId: 'glute-bridge' })])).toEqual({ primary: ['glutes'], secondary: ['hamstrings'] });
});

it('a group that is primary for one exercise and secondary for another is primary only', () => {
  // chest-press: chest primary, front shoulders secondary; shoulder-press: the other way round
  const m = sessionMuscles([set('chest-press'), set('shoulder-press')]);
  expect(m.primary).toEqual(['chest', 'front_shoulders']);
  expect(m.secondary).toEqual(['triceps']);
});

it('leaves out unknown ids, cardio blocks, the core and stretch finisher, and core', () => {
  const none = sessionMuscles([set('warmup-bike'), set('incline-walk'), set('finisher-easy'), set('core-stretch-finisher'), set('plank'), set('my-own-lift')]);
  expect(none).toEqual({ primary: [], secondary: [] });
  expect(hasMuscles(none)).toBe(false);
  // Mixed with a mapped lift, only the lift counts
  expect(sessionMuscles([set('my-own-lift'), set('seated-leg-curl'), set('plank')])).toEqual({ primary: ['hamstrings'], secondary: [] });
});

it('lists primary first, then secondary, each in the shared display order', () => {
  // Added in a jumbled order: leg press (quads; glutes, inner thighs), row, chest press
  const m = sessionMuscles([set('leg-press'), set('seated-row'), set('chest-press')]);
  expect(m).toEqual({
    primary: ['back', 'chest', 'quads'],
    secondary: ['front_shoulders', 'rear_shoulders', 'biceps', 'triceps', 'glutes', 'inner_thighs'],
  });
  expect(musclesLine(m)).toBe('Back · Chest · Quads · Front shoulders · Rear shoulders · Biceps · Triceps · Glutes · Inner thighs');
  expect(musclesSpoken(m)).toBe('Muscles worked: mainly Back, Chest, Quads; also Front shoulders, Rear shoulders, Biceps, Triceps, Glutes, Inner thighs');
  expect(musclesSpoken(sessionMuscles([set('seated-leg-curl')]))).toBe('Muscles worked: mainly Hamstrings');
});

it('a catalogue lift counts under its own map, with the new groups named and spoken', () => {
  const m = sessionMuscles([set('db-lateral-raise'), set('wrist-curl'), set('back-extension')]);
  expect(m).toEqual({ primary: ['lower_back', 'side_shoulders', 'forearms', 'glutes'], secondary: ['hamstrings'] });
  expect(musclesSpoken(m)).toBe('Muscles worked: mainly Lower back, Side shoulders, Forearms, Glutes; also Hamstrings');
});

it('names the four groups added with the lift catalogue', () => {
  const m = { primary: ['side_shoulders', 'calves'], secondary: ['lower_back', 'forearms'] } as const;
  expect(musclesLine({ primary: [...m.primary], secondary: [...m.secondary] })).toBe('Side shoulders · Calves · Lower back · Forearms');
});
