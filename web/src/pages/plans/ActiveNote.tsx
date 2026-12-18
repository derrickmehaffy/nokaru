import type { TrainingPlan } from '../../data/plans/contract';
import { Icon } from '../../ui/Icon';

/**
 * What "active" means today: the phone runs the active plan only from the app version that
 * supports plans; until then it keeps the built-in plan.
 */
export function ActiveNote({ active, compact }: { active: Pick<TrainingPlan, 'name'> | null; compact?: boolean }) {
  return (
    <div className={`pl-active-note${compact ? ' compact' : ''}`}>
      <Icon name="phone" size={20} />
      <p>
        {active ? (
          <>
            <strong>{active.name}</strong> is your active plan.{' '}
          </>
        ) : (
          <>No plan is active. </>
        )}
        The phone runs the active plan from the app version that supports plans. Until then it keeps the built-in plan.
      </p>
    </div>
  );
}
