/**
 * A lift's own unit in the live snapshot (mcp-live-gym.md §2a, app-config `liveLiftUnit`): with it, a
 * lift's weights go out in the unit its card enters it in, unconverted, and say so, as do `current`
 * and `next`; without it, every weight in `units` and no `unit`, as before. Synthetic figures.
 */
import { LiveSnapshot } from '@nokaru/shared';

import type { GymDraft } from '../../draft';
import { buildSnapshot, entryUnitOf } from '../snapshot';
import { liveDraft, T0 } from '../testing';

/** The draft with chest press entered in kg at `kg` and the rest in lb. */
function mixed(kg = 40): GymDraft {
  const d = liveDraft();
  return { ...d, exercises: { ...d.exercises, 'chest-press': { ...d.exercises['chest-press'], unit: 'kg', weightText: String(kg) } } };
}
const snap = (d: GymDraft, liftUnit: boolean) => {
  const s = buildSnapshot(d, { version: 0, units: 'lb', now: T0, liftUnit });
  if (!s) throw new Error('no snapshot');
  return s;
};
const ex = (s: LiveSnapshot, id: string) => s.exercises.find((e) => e.exerciseId === id)!;

it('entryUnitOf is the unit the card enters the lift in', () => {
  const d = mixed();
  expect(entryUnitOf(d, 'chest-press')).toBe('kg');
  expect(entryUnitOf(d, 'leg-press')).toBe('lb');
});

it('on: each lift says its unit, and its weights are in it, unconverted', () => {
  const s = snap(mixed(), true);
  expect(ex(s, 'chest-press').unit).toBe('kg');
  expect(ex(s, 'chest-press').sets.filter((x) => !x.warmup).every((x) => x.weight === 40)).toBe(true);
  expect(ex(s, 'leg-press').unit).toBe('lb');
  expect(LiveSnapshot.safeParse(s).success).toBe(true);
});

it('on: current and next take their lift’s unit', () => {
  const s = snap(mixed(), true);
  expect(s.current?.unit).toBe(ex(s, s.current!.exerciseId).unit);
  expect(s.next?.unit).toBe(ex(s, s.next!.exerciseId).unit);
});

it('off: no unit anywhere, every weight in `units` as before', () => {
  const s = snap(mixed(), false);
  expect(ex(s, 'chest-press')).not.toHaveProperty('unit');
  expect(s.current).not.toHaveProperty('unit');
  // 40 kg in lb, snapped to the 5 lb grid, as today
  expect(ex(s, 'chest-press').sets.filter((x) => !x.warmup)[0]!.weight).toBe(90);
});
