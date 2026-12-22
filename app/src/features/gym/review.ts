/**
 * The gym session review (read-only): what a saved session did, from its workout_sessions row
 * alone. The draft is never read, so a session pulled from another device reads the same.
 *
 * What a saved row can say (docs/contracts/gym.md): the slots in program order (the order
 * actually done isn't stored), each set's weight as entered in its unit, reps and done, the
 * exercise done instead of the slot's (swapId; not why), the cardio minutes, and start and end.
 * A slot with no sets in a strength session was skipped; why (not here, nothing possible, all
 * busy) and "Do later" aren't stored.
 */
import { exerciseLoad, sessionKind, SLOTS, type SetHeartRate } from '@nokaru/shared';

import { effortCopy } from '@/features/activity/effort';

import { withWarmups } from './copy';
import { doneWorkingSets } from './setCount';
import { liftName, type SlotId } from './library';
import { formatWeight, weekLabel } from './plan';
import type { WorkoutCardio, WorkoutSessionRow, WorkoutSet } from './schema';
import { liftSpoken, liftText } from '@/units/lift';
import { effortCopy as setEffortCopy } from './setEffort';

export const reviewCopy = {
  title: 'Gym session',
  'hr.avg': '{n} avg',
  'hr.max': '{n} max',
  'hr.drop': '−{n} in 1 min',
  'hr.a11y': 'Heart rate {parts}',
  'hr.a11y.avg': '{n} average',
  'hr.a11y.max': '{n} highest',
  'hr.a11y.drop': 'fell {n} in the minute after',
  'title.walk': 'Incline walk',
  'at.gym': 'At {gym}',
  'at.removed': 'At a removed gym',
  /** #955: a session imported from another app's export. */
  'imported.strong': 'Imported from Strong',
  'imported.hevy': 'Imported from Hevy',
  'time.range': '{start} – {end} · {min} min',
  'time.open': 'Started {start} · not finished',
  // A non-breaking hyphen (U+2011): never "Warm / -up" at 200% (QA)
  'set.warmup': 'Warm‑up',
  'set.n': 'Set {n}',
  'set.notDone': 'not done',
  'set.text': '{weight} × {reps}',
  'set.bodyweight': 'BW × {reps}',
  'set.bodyweightPlus': 'BW + {weight} × {reps}',
  'set.band': 'Band × {reps}',
  'set.help': '{weight} of help × {reps}',
  'set.noHelp': 'No help × {reps}',
  // What a screen reader says for each (QA 2 on #926: never "9.1 kg (20 lb) × 10")
  'set.text.spoken': '{weight}, {reps}',
  'set.bodyweight.spoken': 'Bodyweight, {reps}',
  'set.bodyweightPlus.spoken': 'Bodyweight plus {weight}, {reps}',
  'set.band.spoken': 'Band, {reps}',
  'set.help.spoken': '{weight} of help, {reps}',
  'set.noHelp.spoken': 'No help, {reps}',
  'head.count': '{done} of {total}',
  'head.a11y': '{n}. {name}, {done} of {total} sets done',
  swapped: 'Swapped from {name}',
  skipped: 'Skipped',
  'cardio.warmup': 'Warm‑up',
  'cardio.finisher': 'Finisher',
  'cardio.incline_walk': 'Incline walk',
  'cardio.minutes': '{min} min',
  'totals.exercises': '{done} of {total} exercises',
  'totals.sets': '{done} of {total} sets',
  'totals.cardio': '{kind} {min} min',
  'history.row': '{title} · {detail}',
  'history.open': 'Open the review of this gym session',
  missing: "This session isn't on this phone.",
  // #994: "Did anything hurt?" (health data: kept with the session, never logged)
  'hurt.question': 'Did anything hurt?',
  'hurt.question.hint': 'Kept with this session. Tap your answer again to clear it.',
  'hurt.no': 'No',
  'hurt.yes': 'Yes',
  'hurt.where': 'Where?',
  'hurt.area.knee': 'Knee',
  'hurt.area.back': 'Back',
  'hurt.area.shoulder': 'Shoulder',
  'hurt.area.other': 'Other',
  'hurt.note': 'A note (optional)',
  'hurt.note.hint': 'Up to 100 characters. Saved when you leave the field.',
  done: 'Done',
} as const;

export type ReviewCopyKey = keyof typeof reviewCopy;

export function rfmt(key: ReviewCopyKey, vars: Record<string, string | number> = {}): string {
  return reviewCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export interface ReviewSet {
  /** "Warm-up" or "Set 1" (working sets are numbered from 1, warm-ups apart). */
  label: string;
  /** "90 lb × 10", "BW × 12", "Band × 12", "40 lb of help × 8", "No help × 8", or "not done". */
  text: string;
  /** The same for a screen reader, in words: "90 pounds, 10 reps", "Bodyweight, 12 reps". */
  spoken: string;
  done: boolean;
  warmup: boolean;
  /** Its heart rate (activity.md §2), once Health Connect has it; null otherwise. */
  hr: SetHeartRate | null;
}

export type ReviewItem =
  | { kind: 'cardio'; cardio: WorkoutCardio['kind']; name: string; minutes: number; enrichment: WorkoutCardio['enrichment'] | null }
  | {
      kind: 'exercise';
      slot: SlotId;
      /** The exercise done: the swap when swapped, else the slot's (personal bests are keyed by it). */
      exerciseId: string;
      /** What was done: the swap's name when swapped, else the slot's. */
      name: string;
      /** The slot's own exercise when a swap was done instead, else null. */
      swappedFrom: string | null;
      sets: ReviewSet[];
      /** Working sets done, and shown (warm-ups don't count, as on the gym day). */
      done: number;
      total: number;
    }
  | { kind: 'skipped'; slot: SlotId; name: string };

export interface SessionReview {
  clientId: string;
  localDate: string;
  sequenceNo: number;
  /** "3", or "12+" past the plan. */
  week: string;
  /** No sets at all: a walk session (incline walk or finisher only), with no slots to list. */
  walkOnly: boolean;
  startedAt: string;
  endedAt: string | null;
  /** Whole minutes from start to end (at least 1), or null while not finished. */
  minutes: number | null;
  items: ReviewItem[];
  /** The user's own 0–10 rating (P13, session-effort.md), or null: not rated (or not a whole 0–10). */
  effort: number | null;
  /** setsDone/setsTotal: working sets only; warmupsDone: warm-up sets done, said apart ("· 2 warm-ups"). */
  totals: { exercisesDone: number; exercisesTotal: number; setsDone: number; setsTotal: number; warmupsDone: number; cardio: { kind: WorkoutCardio['kind']; minutes: number }[] };
}

const nameOf = liftName;

/**
 * A set by the exercise's load in the catalog (as the gym day's "Last time" line): BW only for a
 * real bodyweight move, Band for a band one, help for an assisted machine, and otherwise the
 * weight as entered, 0 included ("0 lb × 10": a machine ticked with no weight, never "BW").
 */
function setText(s: WorkoutSet, exerciseId: string): { text: string; spoken: string } {
  if (!s.done || s.reps == null) return { text: reviewCopy['set.notDone'], spoken: reviewCopy['set.notDone'] };
  const reps = s.reps;
  const said = `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
  // #950: how it felt and its tag, when it has them: "90 lb × 10 · hard · drop", said "…, hard, drop set"
  const marks = [s.effort ? setEffortCopy.short[s.effort] : null, s.tag ? setEffortCopy.short[s.tag] : null].filter((m): m is string => m !== null);
  const saidMarks = [s.effort ? setEffortCopy.short[s.effort] : null, s.tag ? setEffortCopy.tag[s.tag].toLowerCase() : null].filter((m): m is string => m !== null);
  const both = (key: SetKey, weighted: boolean) => ({
    text: rfmt(key, weighted ? { weight: liftText(s.weight, s.unit), reps } : { reps }) + marks.map((m) => ` · ${m}`).join(''),
    spoken: rfmt(`${key}.spoken` as ReviewCopyKey, weighted ? { weight: liftSpoken(s.weight, s.unit), reps: said } : { reps: said }) + saidMarks.map((m) => `, ${m}`).join(''),
  });
  const load = exerciseLoad(exerciseId);
  // Added weight on a bodyweight move (a vest, a dumbbell held): say it, never drop it (QA)
  if (load === 'bodyweight') return s.weight > 0 ? both('set.bodyweightPlus', true) : both('set.bodyweight', false);
  if (load === 'band') return both('set.band', false);
  if (load === 'assisted') return s.weight === 0 ? both('set.noHelp', false) : both('set.help', true);
  return both('set.text', true);
}

type SetKey = 'set.text' | 'set.bodyweight' | 'set.bodyweightPlus' | 'set.band' | 'set.help' | 'set.noHelp';

/** Whole minutes between two instants, at least 1 (as the "Session saved" card counts). */
export function sessionMinutes(startedAt: string, endedAt: string | null): number | null {
  if (!endedAt) return null;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms)) return null;
  return Math.max(1, Math.round(ms / 60_000));
}

export function buildReview(
  row: Pick<WorkoutSessionRow, 'clientId' | 'localDate' | 'sequenceNo' | 'startedAt' | 'endedAt' | 'sets' | 'cardio'> & Partial<Pick<WorkoutSessionRow, 'effort' | 'repeatOf' | 'routineId' | 'planId'>>,
): SessionReview {
  const sets = row.sets ?? [];
  const cardio = row.cardio ?? [];
  const walkOnly = sets.length === 0;
  const items: ReviewItem[] = [];
  const cardioItem = (c: WorkoutCardio): ReviewItem => ({
    kind: 'cardio',
    cardio: c.kind,
    name: reviewCopy[`cardio.${c.kind}`],
    minutes: c.minutes,
    enrichment: c.enrichment ?? null,
  });

  for (const c of cardio) if (c.kind === 'warmup') items.push(cardioItem(c));

  let exercisesDone = 0;
  let setsDone = 0;
  let setsTotal = 0;
  let warmupsDone = 0;
  const known = new Set<string>(SLOTS);
  const saved = [...new Set(sets.map((s) => s.exerciseId))];
  // Program order, then any slot this app doesn't know (a newer library), in saved order.
  const all = [...SLOTS, ...saved.filter((id) => !known.has(id))] as SlotId[];
  const slots: SlotId[] =
    (row.planId ?? null) !== null
      ? // A custom plan's session (training-plans.md §5) lists its own lifts, never the built-in six:
        // the save writes them in plan-day order (draft.ts toSessionInput), so saved order is plan order
        (saved as SlotId[])
      : // A repeat (gym-repeats.md) copies only the lifts it repeats: the plan's other slots weren't skipped
        sessionKind(row) === 'repeat'
        ? all.filter((slot) => sets.some((s) => s.exerciseId === slot))
        : all;
  if (!walkOnly) {
    for (const slot of slots) {
      const mine = sets.filter((s) => s.exerciseId === slot).sort((a, b) => a.setIndex - b.setIndex);
      if (mine.length === 0) {
        items.push({ kind: 'skipped', slot, name: nameOf(slot) });
        continue;
      }
      const swapId = mine.find((s) => s.swapId)?.swapId ?? null;
      // Mixed variants (owner feedback 2026-12-16): the working sets done as more than one of the
      // slot's variants. One item still (the slot is one lift), named for each; each set says its own.
      const variants = [...new Set(mine.filter((s) => !s.warmup).map((s) => s.swapId ?? slot))];
      const mixed = variants.length > 1;
      let n = 0;
      const rows: ReviewSet[] = mine.map((s) => ({
        label: s.warmup ? reviewCopy['set.warmup'] : mixed ? `${rfmt('set.n', { n: ++n })} · ${nameOf(s.swapId ?? slot)}` : rfmt('set.n', { n: ++n }),
        ...setText(s, s.swapId ?? swapId ?? slot),
        done: s.done && s.reps != null,
        warmup: s.warmup,
        hr: s.done ? (s.hr ?? null) : null,
      }));
      const working = rows.filter((r) => !r.warmup);
      // The one count (setCount.ts), as Move's recent sessions and the saved card
      const done = doneWorkingSets(mine);
      items.push({
        kind: 'exercise',
        slot,
        exerciseId: swapId ?? slot,
        name: mixed ? variants.map(nameOf).join(' + ') : nameOf(swapId ?? slot),
        swappedFrom: !mixed && swapId && swapId !== slot ? nameOf(slot) : null,
        sets: rows,
        done,
        total: working.length,
      });
      if (done > 0) exercisesDone++;
      setsDone += done;
      setsTotal += working.length;
      warmupsDone += rows.filter((r) => r.warmup && r.done).length;
    }
  }

  for (const c of cardio) if (c.kind !== 'warmup') items.push(cardioItem(c));

  return {
    clientId: row.clientId,
    localDate: row.localDate,
    sequenceNo: row.sequenceNo,
    week: weekLabel(row.sequenceNo),
    walkOnly,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    minutes: sessionMinutes(row.startedAt, row.endedAt),
    items,
    effort: row.effort != null && Number.isInteger(row.effort) && row.effort >= 0 && row.effort <= 10 ? row.effort : null,
    totals: {
      exercisesDone,
      exercisesTotal: walkOnly ? 0 : slots.length,
      setsDone,
      setsTotal,
      warmupsDone,
      // As the list shows them: the warm-up first, then the rest as saved
      cardio: [...cardio.filter((c) => c.kind === 'warmup'), ...cardio.filter((c) => c.kind !== 'warmup')].map((c) => ({
        kind: c.kind,
        minutes: c.minutes,
      })),
    },
  };
}

const minutesText = (m: number) => formatWeight(Math.round(m * 10) / 10);

/**
 * "5 of 6 exercises · 15 of 17 sets · 2 warm-ups · Warm-up 5 min · Finisher 8 min" (a walk: just its
 * cardio). The sets count working sets only; warm-up sets done are said apart, and only when any were.
 */
export function totalsLine(r: SessionReview): string {
  const parts: string[] = [];
  if (!r.walkOnly) {
    parts.push(rfmt('totals.exercises', { done: r.totals.exercisesDone, total: r.totals.exercisesTotal }));
    parts.push(withWarmups(rfmt('totals.sets', { done: r.totals.setsDone, total: r.totals.setsTotal }), r.totals.warmupsDone));
  }
  for (const c of r.totals.cardio) {
    parts.push(rfmt('totals.cardio', { kind: reviewCopy[`cardio.${c.kind}`], min: minutesText(c.minutes) }));
  }
  return parts.join(' · ');
}

/** History's row for a session: "Gym session · 52 min · 15 sets", or "Incline walk · 25 min"; then "Effort 7" when rated (P13). */
export function historyRowText(r: SessionReview): string {
  const title = r.walkOnly ? reviewCopy['title.walk'] : reviewCopy.title;
  const detail: string[] = [];
  if (r.minutes != null) detail.push(rfmt('cardio.minutes', { min: r.minutes }));
  if (!r.walkOnly) detail.push(`${r.totals.setsDone} ${r.totals.setsDone === 1 ? 'set' : 'sets'}`);
  if (r.effort != null) detail.push(effortCopy.effort(r.effort));
  return detail.length ? rfmt('history.row', { title, detail: detail.join(' · ') }) : title;
}

/** "18:02" or "6:02 PM" for an instant in `tz`, in the device's clock. */
export function clockLabel(iso: string, tz: string, uses24h: boolean): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: uses24h ? 'h23' : 'h12', timeZone: tz }).format(
    new Date(iso),
  );
}

/** A set's heart-rate line ("128 avg · 151 max · −24 in 1 min") and how it's read aloud; null without numbers. */
export function setHrText(hr: SetHeartRate | null): { text: string; spoken: string } | null {
  if (!hr) return null;
  const text: string[] = [];
  const spoken: string[] = [];
  if (hr.avg != null) {
    text.push(rfmt('hr.avg', { n: hr.avg }));
    spoken.push(rfmt('hr.a11y.avg', { n: hr.avg }));
  }
  if (hr.max != null) {
    text.push(rfmt('hr.max', { n: hr.max }));
    spoken.push(rfmt('hr.a11y.max', { n: hr.max }));
  }
  if (hr.recoveryDrop != null) {
    text.push(rfmt('hr.drop', { n: hr.recoveryDrop }));
    spoken.push(rfmt('hr.a11y.drop', { n: hr.recoveryDrop }));
  }
  if (text.length === 0) return null;
  return { text: text.join(' · '), spoken: rfmt('hr.a11y', { parts: spoken.join(', ') }) };
}

