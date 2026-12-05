/** Leftover names (QA 2 on #263): the rest of a leftover is a share of the original meal. */
import { leftoverChipTitle, nameFraction, restBase, restText } from '@/features/leftovers/logic';

describe('restBase', () => {
  it.each([
    ['Burrito bowl', 'Burrito bowl'],
    ['Burrito bowl (½)', 'Burrito bowl'],
    ['Leftover: Burrito bowl (½)', 'Burrito bowl'],
    ['leftover:  Pad thai (40%) (½)', 'Pad thai'],
    ['Soup (with bread)', 'Soup (with bread)'],
    ['  Chili (¾)  ', 'Chili'],
  ])('%s → %s', (input, base) => expect(restBase(input)).toBe(base));
});

describe('nameFraction', () => {
  it.each([
    ['Burrito bowl (½)', 0.5],
    ['Burrito bowl (¼)', 0.25],
    ['Chili (¾)', 0.75],
    ['Pad thai (40%)', 0.4],
    ['Burrito bowl', null],
    ['Soup (with bread)', null],
  ])('%s → %s', (name, f) => expect(nameFraction(name)).toBe(f));
});

it('half of a (½) leftover is (¼) of the meal; 40% of a (½) is 20%', () => {
  expect(restText(Math.round(0.5 * (nameFraction('Burrito bowl (½)') ?? 1) * 100) / 100)).toBe('¼');
  expect(restText(Math.round(0.4 * (nameFraction('Burrito bowl (½)') ?? 1) * 100) / 100)).toBe('20%');
});

describe('leftoverChipTitle (UX review 1.7: no doubled "Leftover")', () => {
  it.each([
    ['Burrito bowl (½)', 'Leftover: Burrito bowl (½)'],
    ['Leftover turkey spaghetti', 'Leftover turkey spaghetti'],
    ['leftovers chili', 'leftovers chili'],
    ['Leftover: Pad thai (½)', 'Leftover: Pad thai (½)'],
    // Only the word itself, not a name that starts with it
    ['Leftoverish stew', 'Leftover: Leftoverish stew'],
  ])('%s → %s', (name, title) => expect(leftoverChipTitle({ name })).toBe(title));
});
