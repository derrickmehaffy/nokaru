/**
 * The setup 2 targets reveal (spec §8.1, §10): the shared computeTargets
 * (a fixed factor by targets version, whatever the usual day; targets-v2.md), each target
 * with one line of *why*. Copy is calm and factual: the deficit is "moderate",
 * never "−500". The usual-day answer is context only and never changes the target.
 */
import { CALORIE_FLOOR, computeTargets, kgToLb, type FormulaBasis, type TargetsVersion, type Units } from '@nokaru/shared';

export interface RevealTarget {
  key: 'calories' | 'protein' | 'steps';
  icon: string;
  label: string;
  /** The hero value ("1,550", "125", "Your baseline"). */
  value: string;
  unit: string;
  why: string;
}

/** 1550 → "1,550" (fixed grouping; no locale data needed). */
export const groupThousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export interface RevealInput {
  formulaBasis: FormulaBasis;
  birthDate: string;
  heightCm: number;
  startWeightKg: number;
  goalWeightKg: number;
  units: Units;
  /** YYYY-MM-DD the age is counted at (today in the device's zone). */
  asOf: string;
  /** 2 when the server stores the version (new users start on it); else 1 (targets-v2.md §5). */
  targetsVersion?: TargetsVersion | null;
  /** Keep my weight steady (maintenance.md §2): no deficit, and steady wording. */
  goal?: 'lose' | 'maintain';
}

export function revealTargets(p: RevealInput): RevealTarget[] {
  const targets = computeTargets(
    {
      formulaBasis: p.formulaBasis,
      birthDate: p.birthDate,
      heightCm: p.heightCm,
      weightKg: p.startWeightKg,
      // Context only: the shared starting target's factor is fixed whatever this says.
      activityLevel: 'sedentary',
      goalWeightKg: p.goalWeightKg,
      targetsVersion: p.targetsVersion,
      goal: p.goal ?? null,
    },
    p.asOf,
  );
  const steady = p.goal === 'maintain';
  const floored = (steady ? targets.tdee : targets.tdee - 500) < CALORIE_FLOOR[p.formulaBasis];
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
        : steady
          ? 'About what a typical day uses, to keep your weight where it is. From week 4 it follows your real results.'
          : p.targetsVersion === 2
          ? `An estimated moderate deficit below a typical day, so roughly ${perWeek} a week. The app tunes it after 4 weeks.`
          : `A moderate deficit below a mostly sitting day, so roughly ${perWeek} a week. From week 4 it follows your real results.`,
    },
    {
      key: 'protein',
      icon: 'egg_alt',
      label: 'Protein',
      value: String(targets.proteinG),
      unit: 'g protein',
      why: steady
        ? `Helps you keep muscle. ${targets.proteinDayG} g counts as a protein day.`
        : `Keeps muscle while you lose fat. ${targets.proteinDayG} g counts as a protein day.`,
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
