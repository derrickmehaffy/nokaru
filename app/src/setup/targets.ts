/**
 * The setup 2 targets reveal (spec §8.1, §10): computeTargets from
 * @nokaru/shared, each target with one line of *why*. Copy is calm and
 * factual: the deficit is "moderate", never "−500".
 */
import {
  CALORIE_FLOOR,
  computeTargets,
  kgToLb,
  type ActivityLevel,
  type Sex,
  type Units,
} from '@nokaru/shared';

export interface RevealTarget {
  key: 'calories' | 'protein' | 'steps';
  icon: string;
  label: string;
  /** The hero value ("1,830", "145", "Your baseline"). */
  value: string;
  unit: string;
  why: string;
}

/** 1830 → "1,830" (fixed grouping; no locale data needed). */
export const groupThousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const DAY_LABEL: Record<ActivityLevel, string> = {
  sedentary: 'a desk day',
  light: 'a day on your feet',
  moderate: 'a physical work day',
  active: 'a very active day',
};

export interface RevealInput {
  sex: Sex;
  birthDate: string;
  heightCm: number;
  activityLevel: ActivityLevel;
  startWeightKg: number;
  goalWeightKg: number;
  units: Units;
  /** YYYY-MM-DD the age is counted at (today in the device's zone). */
  asOf: string;
}

export function revealTargets(p: RevealInput): RevealTarget[] {
  const targets = computeTargets(
    {
      sex: p.sex,
      birthDate: p.birthDate,
      heightCm: p.heightCm,
      weightKg: p.startWeightKg,
      activityLevel: p.activityLevel,
      goalWeightKg: p.goalWeightKg,
    },
    p.asOf,
  );
  const floored = targets.tdee - 500 < CALORIE_FLOOR[p.sex];
  const perWeek = p.units === 'imperial' ? '1 lb' : '0.5 kg';
  return [
    {
      key: 'calories',
      icon: 'local_fire_department',
      label: 'Calories',
      value: groupThousands(targets.calories),
      unit: 'kcal a day',
      why: floored
        ? 'The lowest target the app sets. Your trend guides any change from here.'
        : `A moderate deficit below what ${DAY_LABEL[p.activityLevel]} burns, so roughly ${perWeek} a week.`,
    },
    {
      key: 'protein',
      icon: 'egg_alt',
      label: 'Protein',
      value: String(targets.proteinG),
      unit: 'g protein',
      why: `Keeps muscle while you lose fat. ${targets.proteinDayG} g counts as a protein day.`,
    },
    {
      key: 'steps',
      icon: 'directions_walk',
      label: 'Steps',
      value: 'Your baseline',
      unit: '',
      why: 'Two weeks of watching your steps first, then up 1,000 at a time.',
    },
  ];
}

/**
 * Milestones are one step per 5 lb from the start down to the goal (spec §8.4);
 * a last partial step counts. 0 when the goal isn't below the start.
 */
export function milestoneCount(startKg: number, goalKg: number): number {
  const lb = kgToLb(startKg) - kgToLb(goalKg);
  return lb > 0 ? Math.ceil(lb / 5 - 1e-9) : 0;
}

export function milestoneLine(startKg: number, goalKg: number, units: Units): string | null {
  const n = milestoneCount(startKg, goalKg);
  if (n === 0) return null;
  const step = units === 'imperial' ? '5 lb' : 'about 2.3 kg';
  return n === 1
    ? `That’s 1 milestone of ${step}. You’ll see it when you get there.`
    : `That’s ${n} milestones of ${step}. You’ll see each one.`;
}
