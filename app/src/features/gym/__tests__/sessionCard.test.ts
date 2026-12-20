/**
 * The session card's text (Research 38, item 2): the set the gym day offers next, by name and
 * "set N of M", or its warm-up; nothing with no set left. Never a weight or reps on the card.
 */
import { toggleSetDone, type GymDraft } from '../draft';
import { liveDraft, T0 } from '../live/testing';
import { cardTitle } from '../sessionCard';

const tickRow = (d: GymDraft, slot: keyof GymDraft['exercises'], row: number): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: toggleSetDone(d.exercises[slot].sets, row, T0) } },
});

it('names the next set: a warm-up first, then "set N of M"; no numbers but the set count', () => {
  let d = liveDraft();
  const sets = d.exercises['leg-press'].sets;
  const working = sets.filter((s) => !s.warmup).length;
  expect(cardTitle(d, null)).toBe('Leg press · warm-up');
  sets.forEach((s, i) => {
    if (s.warmup) d = tickRow(d, 'leg-press', i);
  });
  expect(cardTitle(d, null)).toBe(`Leg press · set 1 of ${working}`);
  expect(cardTitle(d, null)).not.toMatch(/lb|kg|×/);
});
