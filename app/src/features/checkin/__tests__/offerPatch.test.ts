/**
 * The profile change each accepted offer makes (maintenance.md §1, §2; #958). Synthetic figures.
 */
import { offerPatch } from '../complete';

const computed = { calorieTarget: null, goalWeightKg: 61, maintainWeightKg: null };
const handSet = { calorieTarget: 1700, goalWeightKg: 61, maintainWeightKg: 63.4 };

describe('offerPatch', () => {
  it('a calorie step either way sets the target; more steps sets the steps target', () => {
    expect(offerPatch({ kind: 'decreaseKcal', newTarget: 1800, delta: -100 }, computed)).toEqual({ calorieTarget: 1800 });
    expect(offerPatch({ kind: 'increaseKcal', newTarget: 2000, delta: 100 }, computed)).toEqual({ calorieTarget: 2000 });
    expect(offerPatch({ kind: 'increaseSteps', newStepsTarget: 9000, delta: 3000 }, computed)).toEqual({ stepsTarget: 9000 });
  });

  it('start maintaining: the goal, the centre the card showed, the goal weight equal to it; a computed target stays computed', () => {
    expect(offerPatch({ kind: 'startMaintenance', newTarget: 2050, centreKg: 60.8 }, computed)).toEqual({
      goal: 'maintain',
      maintainWeightKg: 60.8,
      goalWeightKg: 60.8,
    });
  });

  it('a hand-set target takes the offered number on a goal switch', () => {
    expect(offerPatch({ kind: 'startMaintenance', newTarget: 2050, centreKg: 60.8 }, handSet)).toEqual({
      goal: 'maintain',
      maintainWeightKg: 60.8,
      goalWeightKg: 60.8,
      calorieTarget: 2050,
    });
    expect(offerPatch({ kind: 'restartLoss', newTarget: 1550 }, handSet)).toEqual({ goal: 'lose', goalWeightKg: 63.4, calorieTarget: 1550 });
  });

  it('lose again: the goal weight is the centre (the goal weight when no centre is stored)', () => {
    expect(offerPatch({ kind: 'restartLoss', newTarget: 1550 }, { ...computed, maintainWeightKg: 63.4 })).toEqual({ goal: 'lose', goalWeightKg: 63.4 });
    expect(offerPatch({ kind: 'restartLoss', newTarget: 1550 }, computed)).toEqual({ goal: 'lose', goalWeightKg: 61 });
  });

  it('lose again with the goal the sheet asked for: that goal weight (QA 2 on #1066)', () => {
    expect(offerPatch({ kind: 'restartLoss', newTarget: 1550 }, { ...computed, maintainWeightKg: 63.4 }, 58)).toEqual({ goal: 'lose', goalWeightKg: 58 });
  });
});
