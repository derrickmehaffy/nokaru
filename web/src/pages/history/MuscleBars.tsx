import { useState } from 'react';
import type { WeeklyMuscleSets, MuscleGroup } from '@nokaru/shared/gym/muscles';
import { liftName } from '../../data/gym';
import { Button } from '../../ui/kit';

/** The group names, as the app's Progress › This week's sets and the session review say them (gym/copy.ts). */
export const MUSCLE_LABEL: Record<MuscleGroup, string> = {
  back: 'Back',
  lower_back: 'Lower back',
  chest: 'Chest',
  front_shoulders: 'Front shoulders',
  side_shoulders: 'Side shoulders',
  rear_shoulders: 'Rear shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  quads: 'Quads',
  glutes: 'Glutes',
  hamstrings: 'Hamstrings',
  inner_thighs: 'Inner thighs',
  calves: 'Calves',
  core: 'Core',
};

const n1 = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/** "1 set", "3.5 sets" (progress/MuscleSets.tsx setCount). */
export const setCount = (n: number) => `${n1(n)} ${n === 1 ? 'set' : 'sets'}`;

/**
 * Sets per muscle group as plain bars, no target line (health-copy.md §3). A set counts fully for the
 * muscles an exercise mainly works and as half for the ones it also works; warm-ups don't count.
 */
export function MuscleBars({ data, limit = 8, caption }: { data: WeeklyMuscleSets; limit?: number; caption: string }) {
  const [all, setAll] = useState(false);
  const groups = data.groups.filter((g) => g.sets > 0).sort((a, b) => b.sets - a.sets);
  const max = Math.max(1, ...groups.map((g) => g.sets));
  const shown = all ? groups : groups.slice(0, limit);
  const rest = data.other + data.coreOnly;
  if (groups.length === 0 && rest === 0) return <p className="muted">No working sets in this time.</p>;
  return (
    <>
      <ul className="muscle-bars" aria-label={caption}>
        {shown.map((g) => (
          <li key={g.group}>
            <span className="mb-label">
              <span>{MUSCLE_LABEL[g.group]}</span>
              <span className="num muted">{setCount(g.sets)}</span>
            </span>
            <span className="mb-track" aria-hidden="true">
              <span className="mb-fill" style={{ width: `${(g.sets / max) * 100}%` }} />
            </span>
            <span className="sr-only">From {g.exercises.map((e) => `${liftName(e.id)} ${n1(e.sets)}`).join(', ')}</span>
          </li>
        ))}
      </ul>
      {rest > 0 ? <p className="muted t-label" style={{ margin: '10px 0 0' }}>{data.coreOnly > 0 ? `Core and other: ${setCount(rest)}` : `Other exercises: ${setCount(rest)} (no muscle map yet)`}</p> : null}
      {groups.length > limit ? (
        <Button tone="ghost" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? 'Show fewer' : 'Show all'}
        </Button>
      ) : null}
    </>
  );
}
