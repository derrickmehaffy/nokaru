import { basisChange, goalSwitchPatch, heightText, parseGoal, parseHeight, steadyCentreKg, weightText, joinNote } from '../logic';

describe('profile logic', () => {
  it('shows a height in the chosen units', () => {
    expect(heightText(191, 'metric')).toBe('191 cm');
    expect(heightText(158.5, 'metric')).toBe('159 cm');
    expect(heightText(191, 'imperial')).toBe('6 ft 3 in');
    expect(heightText(152, 'imperial')).toBe('5 ft 0 in');
  });

  it('reads a typed height as setup does, in range only', () => {
    expect(parseHeight('metric', { cm: '158.5', ft: '', inches: '' })).toBe(158.5);
    expect(parseHeight('metric', { cm: '99', ft: '', inches: '' })).toBeNull();
    expect(parseHeight('metric', { cm: '251', ft: '', inches: '' })).toBeNull();
    expect(parseHeight('metric', { cm: 'tall', ft: '', inches: '' })).toBeNull();
    expect(parseHeight('imperial', { cm: '', ft: '6', inches: '3' })).toBe(191);
    expect(parseHeight('imperial', { cm: '', ft: '5', inches: '' })).toBe(152);
    expect(parseHeight('imperial', { cm: '', ft: '6', inches: '12' })).toBeNull();
    // The metric text is ignored in imperial, and the other way round
    expect(parseHeight('imperial', { cm: '191', ft: '', inches: '' })).toBeNull();
  });

  it('reads a goal weight in the chosen units, in range only', () => {
    expect(parseGoal('54', 'metric')).toBe(54);
    expect(parseGoal('119', 'imperial')).toBeCloseTo(53.977, 3);
    expect(parseGoal('15', 'metric')).toBeNull();
    expect(parseGoal('401', 'metric')).toBeNull();
    expect(parseGoal('', 'metric')).toBeNull();
    expect(weightText(54, 'metric')).toBe('54.0 kg');
    expect(weightText(54, 'imperial')).toBe('119.0 lb');
  });

  it('changes the basis alone when the calorie target is computed', () => {
    expect(basisChange({ calorieTarget: null }, 'male')).toEqual({ patch: { formulaBasis: 'male' }, raisedTo: null });
  });

  it('keeps a hand-set target at or above the new floor', () => {
    expect(basisChange({ calorieTarget: 1500 }, 'male')).toEqual({ patch: { formulaBasis: 'male' }, raisedTo: null });
    expect(basisChange({ calorieTarget: 2200 }, 'female')).toEqual({ patch: { formulaBasis: 'female' }, raisedTo: null });
  });

  it('raises a hand-set target under the new floor to it, in the same patch', () => {
    expect(basisChange({ calorieTarget: 1300 }, 'male')).toEqual({ patch: { formulaBasis: 'male', calorieTarget: 1500 }, raisedTo: 1500 });
    expect(basisChange({ calorieTarget: 1300 }, 'average')).toEqual({ patch: { formulaBasis: 'average', calorieTarget: 1350 }, raisedTo: 1350 });
    expect(basisChange({ calorieTarget: 1300 }, 'female')).toEqual({ patch: { formulaBasis: 'female' }, raisedTo: null });
  });
});

describe('joinNote', () => {
  it('puts a full stop after "Saved" when a sentence follows, and never doubles one', () => {
    expect(joinNote('Saved', 'Your calorie target went up.')).toBe('Saved. Your calorie target went up.');
    expect(joinNote('Saved on this phone.', 'Your calorie target went up.')).toBe('Saved on this phone. Your calorie target went up.');
    expect(joinNote('Saved', null)).toBe('Saved');
    expect(joinNote('Saved')).toBe('Saved');
  });
});

describe('goal switch (maintenance.md §1, #958)', () => {
  it('the centre is the trend, else the latest weigh-in, else the start weight', () => {
    expect(steadyCentreKg(61.2, 61.9, 64)).toBe(61.2);
    expect(steadyCentreKg(null, 61.9, 64)).toBe(61.9);
    expect(steadyCentreKg(null, null, 64)).toBe(64);
  });

  it('keep steady sets the centre and mirrors it into the goal weight; losing again only switches the goal', () => {
    expect(goalSwitchPatch('maintain', 61.2)).toEqual({ goal: 'maintain', maintainWeightKg: 61.2, goalWeightKg: 61.2 });
    expect(goalSwitchPatch('lose', 58)).toEqual({ goal: 'lose', goalWeightKg: 58 });
  });
});
