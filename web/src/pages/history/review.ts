/**
 * A gym session's review and its sets edit, from the workout-sessions row alone. Ported from the
 * app's pure helpers so the web reads and writes exactly as the phone does:
 * - app/src/features/gym/review.ts (buildReview, setText, setHrText, the copy);
 * - app/src/features/gym/sessionEdit.ts (startEdit … editedSets, the setIndex rules);
 * - app/src/features/gym/personalBest.ts (personalBests).
 * The web adds the slot outcomes (gym.md "Slot outcomes" and "Added lifts in `slots`"): skipped
 * with its reason, done later, swapped, added.
 */
import { exerciseLoad } from '@nokaru/shared/gym/library';
import { SLOTS } from '@nokaru/shared/gym/equipment';
import { sessionKind, weekOf, PLAN_WEEKS } from '@nokaru/shared/gym/rules';
import { lbToKg } from '@nokaru/shared/units';
import { MAX_SETS, type SetHeartRate, type SlotOutcome, type WorkoutSession, type WorkoutSet } from '@nokaru/shared/schemas';
import { liftInfo, liftName } from '../../data/gym';

export const reviewCopy = {
  title: 'Gym session',
  walk: 'Incline walk',
  warmup: 'Warm‑up',
  notDone: 'not done',
  skipped: 'Skipped',
  doneAs: 'Done as',
  swappedFrom: 'Swapped from',
  doneLater: 'Done later',
  added: 'Added lift',
  pb: 'Personal best',
} as const;

export const SKIP_REASON: Record<string, string> = {
  equipment_busy: 'Busy right now',
  equipment_missing: 'Not at this gym',
  pain: 'Pain',
  time: 'Short on time',
  energy: 'Low energy',
  sore: 'Sore today',
  other: 'Other reason',
};
export const SWAP_REASON: Record<string, string> = {
  equipment_busy: 'Busy right now',
  equipment_missing: 'Not at this gym',
  pain: 'Pain',
  preference: 'Preferred it',
  other: 'Other reason',
};

export const CARDIO_NAME: Record<WorkoutSession['cardio'][number]['kind'], string> = {
  warmup: 'Warm‑up',
  finisher: 'Finisher',
  incline_walk: 'Incline walk',
};

/** "3", or "12+" past the plan (app gym/plan.ts weekLabel). */
export function weekLabel(sequenceNo: number): string {
  try {
    const p = weekOf(sequenceNo);
    return p.beyondPlan ? `${PLAN_WEEKS}+` : String(p.planWeek);
  } catch {
    return '?';
  }
}

/** "90" or "22.5" (app gym/plan.ts formatWeight). */
export const num = (w: number) => (Number.isInteger(w) ? String(w) : String(Number(w.toFixed(2))));

/** A set by the exercise's load (app review.ts setText). */
export function setText(s: Pick<WorkoutSet, 'done' | 'reps' | 'weight' | 'unit'>, exerciseId: string): string {
  if (!s.done || s.reps == null) return reviewCopy.notDone;
  const load = exerciseLoad(exerciseId);
  if (load === 'bodyweight') return s.weight > 0 ? `BW + ${num(s.weight)} ${s.unit} × ${s.reps}` : `BW × ${s.reps}`;
  if (load === 'band') return `Band × ${s.reps}`;
  if (load === 'assisted') return s.weight === 0 ? `No help × ${s.reps}` : `${num(s.weight)} ${s.unit} of help × ${s.reps}`;
  return `${num(s.weight)} ${s.unit} × ${s.reps}`;
}

/** "128 avg · 151 max · −24 in 1 min" (app review.ts setHrText). */
export function setHrText(hr: SetHeartRate | null | undefined): string | null {
  if (!hr) return null;
  const t: string[] = [];
  if (hr.avg != null) t.push(`${hr.avg} avg`);
  if (hr.max != null) t.push(`${hr.max} max`);
  if (hr.recoveryDrop != null) t.push(`−${hr.recoveryDrop} in 1 min`);
  return t.length ? `Heart rate ${t.join(' · ')}` : null;
}

export interface ReviewSet {
  label: string;
  text: string;
  done: boolean;
  warmup: boolean;
  eased: boolean;
  hr: string | null;
  variant: string;
}

export type ReviewItem =
  | {
      kind: 'exercise';
      /** The planned slot (or the added lift's own id). */
      slot: string;
      /** The variant done: the swap when swapped, else the slot's. */
      exerciseId: string;
      name: string;
      /** The variant's name when it isn't the slot's own (the swap), else null. */
      doneAs: string | null;
      sets: ReviewSet[];
      done: number;
      total: number;
      outcome: SlotOutcome | null;
      added: boolean;
    }
  | { kind: 'skipped'; slot: string; name: string; outcome: SlotOutcome | null; added: boolean };

export interface SessionReview {
  walkOnly: boolean;
  week: string;
  minutes: number | null;
  items: ReviewItem[];
  totals: { exercisesDone: number; exercisesTotal: number; setsDone: number; setsTotal: number; warmupsDone: number };
}

const doneWorking = (sets: readonly WorkoutSet[]) => sets.filter((s) => s.done && !s.warmup && s.reps != null).length;

export function buildReview(row: WorkoutSession): SessionReview {
  const sets = row.sets ?? [];
  const walkOnly = sets.length === 0;
  const outcomes = new Map((row.slots ?? []).map((o) => [o.exerciseId, o]));
  const known = new Set<string>(SLOTS);
  const extra = [...new Set(sets.map((s) => s.exerciseId))].filter((id) => !known.has(id));
  // Added lifts that were skipped have no sets: their entry in `slots` is all there is
  const addedSkipped = (row.slots ?? []).filter((o) => o.added && !sets.some((s) => s.exerciseId === o.exerciseId)).map((o) => o.exerciseId);
  const all = [...SLOTS, ...extra, ...addedSkipped.filter((id) => !extra.includes(id))];
  const slots = sessionKind(row) === 'repeat' ? all.filter((id) => sets.some((s) => s.exerciseId === id)) : all;
  const items: ReviewItem[] = [];
  let exercisesDone = 0;
  let setsDone = 0;
  let setsTotal = 0;
  let warmupsDone = 0;
  if (!walkOnly) {
    for (const slot of slots) {
      const mine = sets.filter((s) => s.exerciseId === slot).sort((a, b) => a.setIndex - b.setIndex);
      const outcome = outcomes.get(slot) ?? null;
      const added = outcome?.added === true || !known.has(slot);
      if (mine.length === 0) {
        items.push({ kind: 'skipped', slot, name: liftName(slot), outcome, added });
        continue;
      }
      const swapId = mine.find((s) => s.swapId)?.swapId ?? null;
      const variants = [...new Set(mine.filter((s) => !s.warmup).map((s) => s.swapId ?? slot))];
      const mixed = variants.length > 1;
      let n = 0;
      const rows: ReviewSet[] = mine.map((s) => {
        const variant = s.swapId ?? swapId ?? slot;
        return {
          label: s.warmup ? reviewCopy.warmup : `Set ${++n}`,
          text: setText(s, variant),
          done: s.done && s.reps != null,
          warmup: s.warmup,
          eased: s.eased === true,
          hr: s.done ? setHrText(s.hr) : null,
          variant: liftName(s.swapId ?? slot),
        };
      });
      const done = doneWorking(mine);
      const variant = swapId ?? slot;
      items.push({
        kind: 'exercise',
        slot,
        exerciseId: variant,
        name: liftName(slot),
        doneAs: mixed ? variants.map(liftName).join(' + ') : variant !== slot ? liftName(variant) : null,
        sets: rows,
        done,
        total: rows.filter((r) => !r.warmup).length,
        outcome,
        added,
      });
      if (done > 0) exercisesDone++;
      setsDone += done;
      setsTotal += rows.filter((r) => !r.warmup).length;
      warmupsDone += rows.filter((r) => r.warmup && r.done).length;
    }
  }
  return {
    walkOnly,
    week: weekLabel(row.sequenceNo),
    minutes: row.endedAt ? Math.max(1, Math.round((Date.parse(row.endedAt) - Date.parse(row.startedAt)) / 60_000)) : null,
    items,
    totals: { exercisesDone, exercisesTotal: walkOnly ? 0 : slots.length, setsDone, setsTotal, warmupsDone },
  };
}

/** "5 of 6 exercises · 15 of 17 sets · 2 warm-ups" (app review.ts totalsLine, without the cardio). */
export function totalsLine(r: SessionReview): string {
  if (r.walkOnly) return '';
  const parts = [`${r.totals.exercisesDone} of ${r.totals.exercisesTotal} exercises`, `${r.totals.setsDone} of ${r.totals.setsTotal} sets`];
  if (r.totals.warmupsDone > 0) parts.push(`${r.totals.warmupsDone} ${r.totals.warmupsDone === 1 ? 'warm‑up' : 'warm‑ups'}`);
  return parts.join(' · ');
}

/** A lift's outcome as words, or null for a plain "done". */
export function outcomeText(o: SlotOutcome | null): string | null {
  if (!o) return null;
  if (o.outcome === 'skipped') return o.reason ? `${reviewCopy.skipped} · ${SKIP_REASON[o.reason] ?? SKIP_REASON.other}` : reviewCopy.skipped;
  if (o.outcome === 'done_later') return o.order ? `${reviewCopy.doneLater} · done ${ordinal(o.order)}` : reviewCopy.doneLater;
  if (o.outcome === 'swapped') return `Swapped · ${SWAP_REASON[o.reason ?? 'other'] ?? SWAP_REASON.other}`;
  return null;
}

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

/* ---------- personal bests (app gym/personalBest.ts) ---------- */

const score = (s: WorkoutSet) => (s.unit === 'kg' ? s.weight : lbToKg(s.weight)) * (s.reps ?? 0);

/** For each session (documentId), the exercises it set a personal best on. */
export function personalBests(rows: readonly WorkoutSession[]): Map<string, Set<string>> {
  const sorted = [...rows].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.sequenceNo - b.sequenceNo);
  const best = new Map<string, number>();
  const out = new Map<string, Set<string>>();
  for (const row of sorted) {
    const top = new Map<string, number>();
    for (const s of row.sets ?? []) {
      if (!s.done || s.warmup || s.reps == null || s.eased) continue;
      const id = s.swapId ?? s.exerciseId;
      if (exerciseLoad(id) !== 'external') continue;
      top.set(id, Math.max(top.get(id) ?? 0, score(s)));
    }
    const key = (row as { documentId?: string }).documentId ?? row.clientId;
    for (const [id, value] of top) {
      const before = best.get(id);
      if (before !== undefined && value > before + 1e-9) out.set(key, new Set([...(out.get(key) ?? []), id]));
      if (before === undefined || value > before) best.set(id, value);
    }
  }
  return out;
}

/* ---------- the sets edit (app gym/sessionEdit.ts) ---------- */

const MAX_WEIGHT = 2000;

export interface EditSet {
  key: string;
  exerciseId: string;
  swapId: string | null;
  setIndex: number;
  unit: WorkoutSet['unit'];
  weight: number;
  reps: number;
  done: boolean;
  warmup: boolean;
}

export interface SessionEdit {
  sets: EditSet[];
  orig: Record<string, WorkoutSet>;
  removed: string[];
  added: number;
}

export interface EditLift {
  exerciseId: string;
  variant: string;
  name: string;
  sets: EditSet[];
}

const clampReps = (r: number) => Math.max(0, Math.min(50, Math.round(r)));
const clampWeight = (w: number) => (Number.isFinite(w) ? Math.max(0, Math.min(MAX_WEIGHT, Math.round(w * 100) / 100)) : 0);
const variantOf = (s: Pick<WorkoutSet, 'exerciseId' | 'swapId'>) => s.swapId ?? s.exerciseId;
const defaultRepsOf = (variant: string) => liftInfo(variant)?.repRange[0] ?? 10;

export function startEdit(row: Pick<WorkoutSession, 'sets'>): SessionEdit {
  const saved = row.sets ?? [];
  const orig: Record<string, WorkoutSet> = {};
  const sets = saved.map((s, i): EditSet => {
    const key = `o${i}`;
    orig[key] = s;
    const before = saved
      .slice(0, i)
      .reverse()
      .find((p) => p.exerciseId === s.exerciseId && p.reps != null);
    return { key, exerciseId: s.exerciseId, swapId: s.swapId ?? null, setIndex: s.setIndex, unit: s.unit, weight: s.weight, reps: s.reps ?? before?.reps ?? defaultRepsOf(variantOf(s)), done: s.done, warmup: s.warmup };
  });
  return { sets, orig, removed: [], added: 0 };
}

export function editLifts(edit: SessionEdit): EditLift[] {
  const known = new Set<string>(SLOTS);
  const ids = [...SLOTS, ...[...new Set(edit.sets.map((s) => s.exerciseId))].filter((id) => !known.has(id))];
  const out: EditLift[] = [];
  for (const id of ids) {
    const sets = edit.sets.filter((s) => s.exerciseId === id).sort((a, b) => a.setIndex - b.setIndex);
    if (sets.length === 0) continue;
    const variant = sets.find((s) => s.swapId)?.swapId ?? id;
    out.push({ exerciseId: id, variant, name: liftName(variant), sets });
  }
  return out;
}

/** Whether a lift's weight is edited (not for bodyweight or band moves). */
export function weightedLift(variant: string): boolean {
  const load = exerciseLoad(variant);
  return load !== 'bodyweight' && load !== 'band';
}

const patch = (edit: SessionEdit, key: string, f: (s: EditSet) => EditSet): SessionEdit => ({ ...edit, sets: edit.sets.map((s) => (s.key === key ? f(s) : s)) });
export const setEditWeight = (edit: SessionEdit, key: string, weight: number) => patch(edit, key, (s) => ({ ...s, weight: clampWeight(weight) }));
export const setEditReps = (edit: SessionEdit, key: string, reps: number) => patch(edit, key, (s) => ({ ...s, reps: clampReps(reps) }));
export const toggleEditDone = (edit: SessionEdit, key: string) => patch(edit, key, (s) => ({ ...s, done: !s.done }));
export const toggleEditWarmup = (edit: SessionEdit, key: string) => patch(edit, key, (s) => ({ ...s, warmup: !s.warmup }));

export function canRemove(edit: SessionEdit, key: string): boolean {
  const s = edit.sets.find((x) => x.key === key);
  return !!s && edit.sets.filter((x) => x.exerciseId === s.exerciseId).length > 1;
}

export function removeEditSet(edit: SessionEdit, key: string): SessionEdit {
  if (!canRemove(edit, key)) return edit;
  return { ...edit, sets: edit.sets.filter((s) => s.key !== key), removed: key in edit.orig ? [...edit.removed, key] : edit.removed };
}

function nextSetIndex(edit: SessionEdit, exerciseId: string): number | null {
  const all = [...Object.values(edit.orig), ...edit.sets].filter((s) => s.exerciseId === exerciseId).map((s) => s.setIndex);
  const next = all.length ? Math.max(...all) + 1 : 0;
  return next <= MAX_SETS - 1 ? next : null;
}

export function canAddSet(edit: SessionEdit, exerciseId: string): boolean {
  return edit.sets.length < MAX_SETS && nextSetIndex(edit, exerciseId) !== null && edit.sets.some((s) => s.exerciseId === exerciseId);
}

export function addEditSet(edit: SessionEdit, exerciseId: string): SessionEdit {
  if (!canAddSet(edit, exerciseId)) return edit;
  const mine = edit.sets.filter((s) => s.exerciseId === exerciseId).sort((a, b) => a.setIndex - b.setIndex);
  const above = mine[mine.length - 1];
  const made: EditSet = { key: `a${edit.added + 1}`, exerciseId, swapId: above.swapId, setIndex: nextSetIndex(edit, exerciseId)!, unit: above.unit, weight: above.weight, reps: above.reps, done: false, warmup: false };
  const at = edit.sets.indexOf(above) + 1;
  return { ...edit, added: edit.added + 1, sets: [...edit.sets.slice(0, at), made, ...edit.sets.slice(at)] };
}

function changesOf(e: EditSet, o: WorkoutSet, base: WorkoutSet, endedAt: string): Partial<WorkoutSet> {
  const out: Partial<WorkoutSet> = {};
  if (e.weight !== o.weight) out.weight = e.weight;
  if (e.warmup !== o.warmup) out.warmup = e.warmup;
  if (e.done !== o.done) {
    out.done = e.done;
    if (e.done) {
      out.reps = e.reps;
      out.doneAt = endedAt;
      out.hr = base.hr ?? null;
    } else {
      out.reps = null;
      out.doneAt = null;
      out.hr = null;
    }
  } else if (e.done && e.reps !== o.reps) {
    out.reps = e.reps;
  }
  if (Object.keys(out).length === 0) return out;
  return { doneAt: base.doneAt ?? null, hr: base.hr ?? null, ...out };
}

const keyOf = (s: Pick<WorkoutSet, 'exerciseId' | 'setIndex'>) => `${s.exerciseId}#${s.setIndex}`;

/** The whole `sets` array to save: the row's sets now, with the edit applied. */
export function editedSets(edit: SessionEdit, current: readonly WorkoutSet[], endedAt: string): WorkoutSet[] {
  const byKey = new Map<string, { e: EditSet; o: WorkoutSet }>();
  for (const e of edit.sets) {
    const o = edit.orig[e.key];
    if (o) byKey.set(keyOf(o), { e, o });
  }
  const removed = new Set(edit.removed.map((k) => keyOf(edit.orig[k])));
  const out: WorkoutSet[] = [];
  for (const c of current) {
    const k = keyOf(c);
    if (removed.has(k)) continue;
    const hit = byKey.get(k);
    const changes = hit ? changesOf(hit.e, hit.o, c, endedAt) : {};
    out.push(Object.keys(changes).length ? { ...c, ...changes } : c);
  }
  for (const e of edit.sets) {
    if (e.key in edit.orig) continue;
    const made: WorkoutSet = { exerciseId: e.exerciseId, ...(e.swapId ? { swapId: e.swapId } : {}), setIndex: e.setIndex, warmup: e.warmup, weight: e.weight, unit: e.unit, reps: e.done ? e.reps : null, done: e.done, doneAt: e.done ? endedAt : null, hr: null } as WorkoutSet;
    let at = -1;
    out.forEach((s, i) => {
      if (s.exerciseId === e.exerciseId) at = i;
    });
    if (at < 0) out.push(made);
    else out.splice(at + 1, 0, made);
  }
  return out;
}

export function editChanged(edit: SessionEdit): boolean {
  if (edit.removed.length > 0 || edit.sets.some((s) => !(s.key in edit.orig))) return true;
  const fake = '1970-01-01T00:00:00.000Z';
  return edit.sets.some((e) => Object.keys(changesOf(e, edit.orig[e.key], edit.orig[e.key], fake)).length > 0);
}
