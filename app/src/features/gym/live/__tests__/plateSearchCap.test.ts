/**
 * The "nearest above" plate search is capped (Security on #562): however the plates fall, liftWeight
 * tries at most PLATE_SEARCH_MAX totals above the one below, then keeps the one below.
 */
import type { PlateSetup } from '../../plates';
import { liftWeight, PLATE_SEARCH_MAX } from '../apply';

// jest.mock is hoisted above the imports, so liftWeight sees the mock
const calls = { n: 0 };
jest.mock('../../plates', () => {
  const actual = jest.requireActual('../../plates');
  return {
    ...actual,
    // Never exact above: the worst case, so only the cap ends the search
    platesPerSide: (input: { total: number }) => {
      calls.n++;
      return { perSide: [], exact: false, loadable: Math.floor(input.total / 10) * 10 };
    },
  };
});

describe('liftWeight plate search cap', () => {
  beforeEach(() => {
    calls.n = 0;
  });

  it('tries at most PLATE_SEARCH_MAX totals above, then keeps the one below', () => {
    // 0.25 kg plates: steps of 0.5 kg up to 2000 would be about 4000 tries without the cap
    const plates: PlateSetup = { family: 'leg-press', base: 0, available: [0.25], unit: 'kg', unitMismatch: false };
    const out = liftWeight(115, 'lb', 'kg', plates);
    // One call for the weight below, then the capped search
    expect(calls.n).toBeLessThanOrEqual(PLATE_SEARCH_MAX + 1);
    expect(calls.n).toBe(PLATE_SEARCH_MAX + 1);
    expect(out).toBe(50); // the loadable total below (the mock floors to 10s)
  });

  it('the cap is 200', () => {
    expect(PLATE_SEARCH_MAX).toBe(200);
  });
});
