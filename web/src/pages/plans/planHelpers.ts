/**
 * Plans: pure helpers shared by the list, the full view and the editor. Words follow the app's gym
 * copy (app/src/features/gym/copy.ts): "per dumbbell", "with the bar", "of help", "Warm-up set".
 */
import { MAX_SETS_PER_LIFT, setsInWeek, TrainingPlanInput, type PlanDay, type PlanLift, type TrainingPlan } from '../../data/plans/contract';
import { PLAN_TEMPLATES, type PlanTemplate } from '../../data/plans/templates';
import { BODY_AREA_LABEL, fmtWeight, liftInfo, liftName, weightBasisOf, weightBasisText } from '../../data/gym';
import { uuid } from '../../data/store';

export type PlanShape = Pick<TrainingPlanInput, 'weeks' | 'days' | 'weekdays' | 'lighterWeeks' | 'weekSets'>;

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const PROGRESSION_LABEL: Record<PlanLift['progression'], string> = {
  double: 'Add reps, then weight',
  reps: 'Add reps',
  none: 'Keep it steady',
};
export const PROGRESSION_HINT: Record<PlanLift['progression'], string> = {
  double: 'Work up to the top of the rep range on every set, then add a little weight and start again at the bottom.',
  reps: 'Add a rep when every set feels good, up to the top of the range. For bodyweight and core lifts.',
  none: 'The same weight and reps every time. For lifts you keep for practice or comfort.',
};

/** A short key for a new day or lift, unique enough inside one plan (PlanKey: 1–16 of a-z, 0-9, -). */
export const newKey = (prefix: 'd' | 'l'): string => `${prefix}-${uuid().replace(/-/g, '').slice(0, 8)}`;

export const restText = (sec: number): string => {
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m} min ${s} s` : `${m} min`;
};
export const restShort = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}:${String(s).padStart(2, '0')}` : `${s} s`;
};

export const repsText = (l: Pick<PlanLift, 'repMin' | 'repMax'>): string => (l.repMin === l.repMax ? `${l.repMin}` : `${l.repMin}–${l.repMax}`);

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const setsText = (required: number, optional: number): string => (optional ? `${plural(required, 'set')} +${optional}` : plural(required, 'set'));

/* ---------- what a start weight means ---------- */

const MACHINE_BASES = new Set(['stack', 'plates_only', 'with_sled']);

/**
 * The words after a start weight, with no gym known (the plan editor knows no gym's plates): one
 * dumbbell for two-dumbbell lifts, the bar included, the pin on a stack, and "depends on your gym"
 * for machines, where a plate-loaded one may be counted with or without its sled.
 */
export function startWeightBasis(exerciseId: string): { short: string | null; hint: string; machine: boolean; kind: 'weight' | 'help' | 'none' } {
  const info = liftInfo(exerciseId);
  const load = info?.load ?? 'external';
  if (load === 'assisted') return { short: 'of help', hint: 'The help the machine gives. Less help is harder.', machine: false, kind: 'help' };
  if (load !== 'external') return { short: null, hint: load === 'band' ? 'A band lift: no start weight.' : 'A bodyweight lift: no start weight.', machine: false, kind: 'none' };
  const basis = weightBasisOf(exerciseId, null);
  const text = weightBasisText(basis);
  if (basis === 'per_dumbbell') return { short: text, hint: 'One dumbbell’s weight, not the two together.', machine: false, kind: 'weight' };
  if (basis === 'dumbbell') return { short: text, hint: 'The weight of the one dumbbell.', machine: false, kind: 'weight' };
  if (basis === 'with_bar') return { short: text, hint: 'The total on the bar, the bar included.', machine: false, kind: 'weight' };
  if (basis && MACHINE_BASES.has(basis))
    return {
      short: `${text}, depends on your gym`,
      hint: 'The pin on a stack. On a plate-loaded machine it depends on your gym: plates only while the sled is unknown, the total with the sled once your gym lists it.',
      machine: true,
      kind: 'weight',
    };
  return { short: null, hint: 'The weight you set or hold.', machine: false, kind: 'weight' };
}

export function startWeightText(l: Pick<PlanLift, 'exerciseId' | 'startWeight'>): string | null {
  if (!l.startWeight) return null;
  const b = startWeightBasis(l.exerciseId);
  if (b.kind === 'none') return null;
  return `${fmtWeight(l.startWeight.weight, l.startWeight.unit)}${b.short ? ` ${b.short}` : ''}`;
}

export const areaText = (id: string): string => {
  const a = liftInfo(id)?.bodyArea;
  return a ? BODY_AREA_LABEL[a] : '';
};

export { liftName };

/* ---------- plan maths ---------- */

export const liftsPerDay = (p: Pick<PlanShape, 'days'>): string => {
  const counts = p.days.map((d) => d.lifts.length);
  const lo = Math.min(...counts);
  const hi = Math.max(...counts);
  return lo === hi ? plural(lo, 'lift') : `${lo}–${hi} lifts`;
};

/** Required and optional sets in each week, for the week strip and the grid's footer. */
export function weekTotals(p: PlanShape): { week: number; required: number; optional: number; lighter: boolean }[] {
  return Array.from({ length: p.weeks }, (_, i) => {
    const week = i + 1;
    let required = 0;
    let optional = 0;
    for (const d of p.days)
      for (const l of d.lifts) {
        const s = setsInWeek(p, l, week);
        required += s.requiredSets;
        optional += s.optionalSets;
      }
    return { week, required, optional, lighter: p.lighterWeeks.includes(week) };
  });
}

export function dayTotals(p: PlanShape, day: PlanDay, week: number): { required: number; optional: number } {
  return day.lifts.reduce(
    (acc, l) => {
      const s = setsInWeek(p, l, week);
      return { required: acc.required + s.requiredSets, optional: acc.optional + s.optionalSets };
    },
    { required: 0, optional: 0 },
  );
}

/** "Week 1: 1 set fewer per lift; from week 2: as written", for the ramp's plain-language line. */
export function rampText(p: Pick<PlanShape, 'weekSets' | 'weeks'>): string | null {
  const steps = [...p.weekSets].sort((a, b) => a.fromWeek - b.fromWeek).filter((s) => s.fromWeek <= p.weeks);
  if (!steps.length || steps.every((s) => s.setsDelta === 0)) return null;
  return steps
    .map((s, i) => {
      const end = (steps[i + 1]?.fromWeek ?? p.weeks + 1) - 1;
      const span = end === s.fromWeek ? `Week ${s.fromWeek}` : `Weeks ${s.fromWeek}–${end}`;
      const what = s.setsDelta === 0 ? 'as written' : s.setsDelta < 0 ? `${plural(-s.setsDelta, 'set')} fewer per lift` : `${plural(s.setsDelta, 'set')} more per lift`;
      return `${span}: ${what}`;
    })
    .join('. ');
}

export const MAX_SETS = MAX_SETS_PER_LIFT;

/* ---------- making plans ---------- */

export function blankPlan(): TrainingPlanInput {
  return {
    clientId: uuid(),
    name: 'My plan',
    source: 'scratch',
    templateId: null,
    weeks: 8,
    days: [{ key: newKey('d'), name: 'Day 1', lifts: [], warmupMin: 5, finisherMin: 0 }],
    weekdays: null,
    lighterWeeks: [],
    weekSets: [],
    active: false,
  };
}

export const templateById = (id: string | undefined): PlanTemplate | undefined => PLAN_TEMPLATES.find((t) => t.id === id);

export function fromTemplate(t: PlanTemplate): TrainingPlanInput {
  return { ...structuredClone(t.plan), clientId: uuid(), source: 'template', templateId: t.id, active: false };
}

/** The input part of a stored plan (what create and update take). */
export function inputOf(p: TrainingPlan): TrainingPlanInput {
  const { documentId: _d, updatedAt: _u, deletedAt: _x, revision: _r, ...input } = p;
  return structuredClone(input);
}

export function copyOf(p: TrainingPlan): Omit<TrainingPlanInput, 'clientId'> {
  const { clientId: _c, ...rest } = inputOf(p);
  const name = `${p.name} (copy)`.slice(0, 60);
  return { ...rest, name, source: 'copy', templateId: null, active: false };
}

/** A fresh copy of a day: new keys for the day and every lift, so they stay unique in the plan. */
export function cloneDay(d: PlanDay, name: string): PlanDay {
  return { ...structuredClone(d), key: newKey('d'), name: name.slice(0, 40), lifts: d.lifts.map((l) => ({ ...structuredClone(l), key: newKey('l') })) };
}

export function newLift(exerciseId: string): PlanLift {
  const info = liftInfo(exerciseId);
  const [repMin, repMax] = info?.repRange ?? [8, 12];
  const bodyweight = info && info.load !== 'external' && info.load !== 'assisted';
  return {
    key: newKey('l'),
    exerciseId,
    sets: 3,
    optionalSets: 0,
    repMin,
    repMax: Math.max(repMin, repMax),
    restSec: 90,
    warmup: Boolean(info?.warmupSet),
    progression: bodyweight ? 'reps' : 'double',
    startWeight: null,
    note: null,
  };
}

/* ---------- validation, in plain words ---------- */

/** "days[0].lifts[2].repMax", the form's own field name for an issue path. */
export const fieldName = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((s, p) => (typeof p === 'number' ? `${s}[${p}]` : s ? `${s}.${String(p)}` : String(p)), '');

const FRIENDLY: { test: (path: string, code: string) => boolean; text: string }[] = [
  { test: (p, c) => /lifts$/.test(p) && c === 'too_small', text: 'Add at least one lift to this day.' },
  { test: (p, c) => /lifts$/.test(p) && c === 'too_big', text: 'At most 14 lifts in a day.' },
  { test: (p, c) => p === 'days' && c === 'too_big', text: 'At most 7 days in a plan.' },
  { test: (p, c) => /\.name$/.test(p) && c === 'too_small', text: 'Give this day a name.' },
  { test: (p, c) => /\.name$/.test(p) && c === 'too_big', text: 'At most 40 characters.' },
  { test: (p, c) => p === 'name' && c === 'too_small', text: 'Give the plan a name.' },
  { test: (p, c) => p === 'name' && c === 'too_big', text: 'At most 60 characters.' },
  { test: (p, c) => /note$/.test(p) && c === 'too_big', text: 'At most 200 characters.' },
  { test: (p) => /startWeight\.weight$/.test(p), text: 'A weight from 0 to 2000.' },
];

export function friendly(path: string, code: string, message: string): string {
  return FRIENDLY.find((f) => f.test(path, code))?.text ?? (/^(Too small|Too big|Invalid)/.test(message) ? 'This value is out of range.' : message);
}

/** Every issue TrainingPlanInput finds, keyed by the form's field name. */
export function validatePlan(value: unknown): Map<string, string> {
  const res = TrainingPlanInput.safeParse(value);
  const out = new Map<string, string>();
  if (res.success) return out;
  for (const i of res.error.issues) {
    const name = fieldName(i.path);
    if (!out.has(name)) out.set(name, friendly(name, i.code, i.message));
  }
  return out;
}
