/**
 * Setup's "Keep my weight steady" (maintenance.md §1, §2, §5; #958). Synthetic figures.
 */
import { computeTargets } from '@nokaru/shared';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { setupGoalWeightKg, weightsComplete, type SetupDraft } from '@/state/setupDraft';
import { buildProfileInput } from '../profile';
import { revealTargets } from '../targets';

const DRAFT: SetupDraft = {
  units: 'metric',
  heightFt: '',
  heightIn: '',
  heightCmText: '168',
  heightCm: 168,
  birthDate: '1971-05-14',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightText: '63.4',
  startWeightKg: 63.4,
  goalWeightText: '',
  goalWeightKg: null,
  goal: 'maintain',
  fieldErrors: {},
};
const AS_OF = '2026-12-20';

afterEach(() => useAppConfig.setState({ maintenanceGoal: false }));

describe('setup: keep my weight steady', () => {
  it('needs no goal weight: the start weight is the centre and the goal weight', () => {
    expect(weightsComplete(DRAFT)).toBe(true);
    expect(weightsComplete({ ...DRAFT, goal: 'lose' })).toBe(false);
    expect(setupGoalWeightKg(DRAFT)).toBe(63.4);
    expect(setupGoalWeightKg({ ...DRAFT, goal: 'lose', goalWeightKg: 58 })).toBe(58);
  });

  it('saves goal, centre and goal weight only while the server announces maintenanceGoal', () => {
    useAppConfig.setState({ maintenanceGoal: true });
    expect(buildProfileInput(DRAFT, { theme: 'dark', timezone: 'UTC', at: Date.parse(`${AS_OF}T09:00:00Z`) })).toMatchObject({
      goal: 'maintain',
      maintainWeightKg: 63.4,
      goalWeightKg: 63.4,
      startWeightKg: 63.4,
    });
    useAppConfig.setState({ maintenanceGoal: false });
    const without = buildProfileInput(DRAFT, { theme: 'dark', timezone: 'UTC' });
    expect(without).not.toHaveProperty('goal');
    expect(without).not.toHaveProperty('maintainWeightKg');
  });

  it('lose weight sends no goal field (unchanged)', () => {
    useAppConfig.setState({ maintenanceGoal: true });
    const lose = buildProfileInput({ ...DRAFT, goal: 'lose', goalWeightKg: 58 }, { theme: 'dark', timezone: 'UTC' });
    expect(lose).not.toHaveProperty('goal');
    expect(lose.goalWeightKg).toBe(58);
  });

  it('the reveal has no deficit in maintain and says so plainly', () => {
    const base = { formulaBasis: 'average' as const, birthDate: DRAFT.birthDate!, heightCm: 168, startWeightKg: 63.4, goalWeightKg: 63.4, units: 'metric' as const, asOf: AS_OF };
    const steady = revealTargets({ ...base, goal: 'maintain' });
    const maintain = computeTargets({ ...base, weightKg: 63.4, activityLevel: 'sedentary', goal: 'maintain' }, AS_OF);
    expect(steady[0].value).toBe(maintain.calories.toLocaleString('en-US'));
    expect(steady[0].why).not.toMatch(/deficit|a week/);
    expect(steady[1].why).not.toMatch(/lose/);
    // Lose mode, heavier so the deficit stays above the floor: the deficit wording, as before
    expect(revealTargets({ ...base, startWeightKg: 95, goalWeightKg: 80 })[0].why).toMatch(/deficit/);
  });
});
