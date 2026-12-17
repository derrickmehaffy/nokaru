/**
 * One lift of the live workout (app/src/features/gym/GymDayScreen.tsx's card, for the web): its sets
 * edited in place, keyboard first. Enter ticks the set the focus is in, the arrow keys or + and −
 * step the weight or the reps, and the focus moves on to the next set (Workout does that).
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import { EXERCISE_LIBRARY, exerciseLoad, MAX_SETS_PER_LIFT } from '@nokaru/shared/gym';
import type { GymPlates } from '@nokaru/shared/schemas';
import { liftInfo, liftName, weightBasisOf, weightBasisText } from '../../data/gym';
import { Button, ConfirmButton } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { copy, fmt, setsWord } from './copy';
import {
  addWorkingSet,
  chooseVariant,
  editSetReps,
  editSetWeight,
  exerciseOf,
  exOf,
  isSlot,
  planLiftOf,
  planWeekOf,
  prescription,
  removeLastSet,
  removeWarmup,
  setWeight,
  slotVariants,
  variantOfSet,
  withEx,
  type AddedLift,
  type GymDraft,
  type SlotDraft,
} from './draft';
import { formatWeight, lastLine, stepWeight, todayLine, type LastWeight } from './rules';

export type Update = (f: (d: GymDraft) => GymDraft) => void;

/** "2 sets · 10–12 reps · stop with 2–3 left" (copy lift.target). */
export function targetLine(d: GymDraft, key: string): string {
  const p = prescription(d, key);
  const ex = exerciseOf(d, key) ?? key;
  const pl = planLiftOf(d, key);
  const [lo, hi] = pl ? [pl.repMin, pl.repMax] : (liftInfo(ex)?.repRange ?? [10, 12]);
  const week = d.plan ? d.plan.planWeekNo : planWeekOf(d);
  const rir = EXERCISE_LIBRARY.program.volumeRamp[week <= 1 ? 0 : 1].rir.replace('-', '–');
  const sets = p.optionalSets > 0 ? `${p.requiredSets}–${p.maxSets}` : String(p.requiredSets);
  return fmt('lift.target', { sets, setsWord: setsWord(p.maxSets), lo, hi, rir });
}

/** A number field that keeps what's typed ("92.") until it parses, with − and + beside it. */
function NumberStep({
  label,
  value,
  onChange,
  onStep,
  onEnter,
  unit,
  field,
  decimals,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  onStep: (dir: 1 | -1) => void;
  onEnter: () => void;
  unit?: string;
  field: 'weight' | 'reps';
  decimals: boolean;
  disabled?: boolean;
}) {
  const shown = decimals ? formatWeight(value) : String(value);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(shown);
  }, [shown, editing]);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onEnter();
    } else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
      e.preventDefault();
      setEditing(false);
      onStep(1);
    } else if (e.key === 'ArrowDown' || e.key === '-') {
      e.preventDefault();
      setEditing(false);
      onStep(-1);
    }
  };
  return (
    <div className={`mv-num mv-num-${field}`}>
      <button type="button" className="mv-step" tabIndex={-1} aria-label={`Less: ${label}`} onClick={() => onStep(-1)} disabled={disabled || value <= 0}>
        −
      </button>
      <input
        className="num"
        data-field={field}
        aria-label={label}
        inputMode={decimals ? 'decimal' : 'numeric'}
        autoComplete="off"
        value={text}
        disabled={disabled}
        onFocus={(e) => {
          setEditing(true);
          e.currentTarget.select();
        }}
        onBlur={() => setEditing(false)}
        onKeyDown={onKey}
        onChange={(e) => {
          const raw = e.target.value.replace(',', '.').replace(decimals ? /[^0-9.]/g : /[^0-9]/g, '');
          setText(raw);
          const n = Number.parseFloat(raw);
          if (Number.isFinite(n)) onChange(n);
          else if (raw === '') onChange(0);
        }}
      />
      {unit ? <span className="mv-unit">{unit}</span> : null}
      <button type="button" className="mv-step" tabIndex={-1} aria-label={`More: ${label}`} onClick={() => onStep(1)} disabled={disabled}>
        +
      </button>
    </div>
  );
}

export function LiftCard({
  d,
  k,
  current,
  last,
  plates,
  update,
  onTick,
  onSwap,
  onLater,
  onSkip,
  menu,
}: {
  d: GymDraft;
  k: string;
  current: boolean;
  last: Record<string, LastWeight>;
  /** The gym's plates (null: none listed; undefined: no gym). */
  plates: GymPlates | null | undefined;
  update: Update;
  onTick: (k: string, i: number) => void;
  onSwap?: () => void;
  onLater?: () => void;
  onSkip?: () => void;
  /** Extra actions for an added lift (remove, skip with a reason, keep). */
  menu?: React.ReactNode;
}) {
  const x = exOf(d, k)!;
  const slot = isSlot(k) ? (d.exercises[k] as SlotDraft) : null;
  const pl = planLiftOf(d, k);
  const added = slot || pl ? null : (x as AddedLift);
  const exercise = slot ? slot.exercise! : pl ? (pl.doneAs ?? pl.exerciseId) : k;
  const range = pl ? { min: pl.repMin, max: pl.repMax } : undefined;
  const info = liftInfo(exercise);
  const name = liftName(exercise);
  const p = prescription(d, k);
  const variants = slot ? slotVariants(d, k as never) : [];
  const working = x.sets.filter((s) => !s.warmup);
  const doneWorking = working.filter((s) => s.done).length;
  const load = exerciseLoad(exercise);
  const noWeight = load === 'bodyweight' || load === 'band';
  const canAdd = working.length < MAX_SETS_PER_LIFT;
  const lastSet = x.sets[x.sets.length - 1];
  const canRemove = lastSet && !lastSet.warmup && !lastSet.done && lastSet.setIndex > p.requiredSets;
  const plannedFor = slot && slot.exercise !== k ? `Instead of ${liftName(k)}` : pl?.doneAs ? `Instead of ${liftName(pl.exerciseId)}` : null;
  const headingId = `lift-${k}`;

  return (
    <section className={`card mv-lift${current ? ' is-current' : ''}`} aria-labelledby={headingId} data-lift={k}>
      <header className="mv-lift-head">
        <div>
          <h2 id={headingId} className="mv-lift-name">
            {name}
            {current ? <span className="sr-only"> (current exercise)</span> : null}
          </h2>
          <p className="mv-lift-sub">
            {targetLine(d, k)}
            {plannedFor ? ` · ${plannedFor}` : ''}
          </p>
          {pl?.note ? <p className="mv-lift-note muted">{pl.note}</p> : null}
        </div>
        <div className="mv-lift-tags">
          {added ? <span className="chip accent">{added.kept ? copy['lift.added.kept.badge'] : copy['lift.added.badge']}</span> : null}
          <span className="chip num">
            {doneWorking} of {Math.max(p.requiredSets, working.length)}
          </span>
        </div>
      </header>
      <p className="mv-lift-today">{pl?.progression === 'none' && last[exercise] ? copy['lift.today.noHint'] : todayLine(last[exercise], exercise, range)}</p>
      {lastLine(last[exercise]) ? <p className="mv-lift-last muted">{lastLine(last[exercise])}</p> : null}

      <ol className="mv-sets" aria-label={`${name} sets`}>
        {x.sets.map((s, i) => {
          const label = s.warmup ? `${copy['lift.warmupSet']}${x.sets.filter((w) => w.warmup).length > 1 ? ` ${s.step === 2 ? 2 : 1}` : ''}` : fmt('lift.set', { n: s.setIndex });
          const optional = !s.warmup && s.setIndex > p.requiredSets;
          const variant = slot ? variantOfSet(slot, i) : exercise;
          const basis = weightBasisText(weightBasisOf(variant ?? exercise, plates));
          const w = setWeight(x, i);
          const spoken = `${name}, ${label}`;
          return (
            <li key={i} className={`mv-set${s.done ? ' is-done' : ''}${s.warmup ? ' is-warmup' : ''}`} data-set={`${k}-${i}`}>
              <div className="mv-set-label">
                <span className="t-label">{label}</span>
                {optional ? <span className="t-caption muted">optional</span> : null}
              </div>
              {slot && !s.warmup && variants.length > 1 ? (
                <label className="mv-variant">
                  <span className="t-caption muted">{copy['lift.variant.doneAs']}</span>
                  <select
                    className="input"
                    value={variant ?? exercise}
                    disabled={s.done}
                    aria-label={`${spoken} ${copy['lift.variant.doneAs'].toLowerCase()}`}
                    onChange={(e) => update((dd) => withEx(dd, k, (e2) => chooseVariant(e2 as SlotDraft, i, e.target.value, last)))}
                  >
                    {variants.map((v) => (
                      <option key={v} value={v}>
                        {liftName(v)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="mv-variant-gap" />
              )}
              <div className="mv-weight">
                {noWeight ? (
                  <span className="t-caption muted mv-bw">{load === 'band' ? 'Band' : 'Bodyweight'}</span>
                ) : (
                  <>
                    <NumberStep
                      field="weight"
                      label={`${spoken} weight, ${x.unit}`}
                      value={w}
                      unit={x.unit}
                      decimals
                      onChange={(n) => update((dd) => withEx(dd, k, (e2) => editSetWeight(e2, i, n)))}
                      onStep={(dir) => update((dd) => withEx(dd, k, (e2) => editSetWeight(e2, i, stepWeight(setWeight(e2, i), dir, e2.unit))))}
                      onEnter={() => onTick(k, i)}
                    />
                    {basis ? <span className="mv-basis">{basis}</span> : null}
                  </>
                )}
              </div>
              <NumberStep
                field="reps"
                label={`${spoken} reps`}
                value={s.reps}
                unit="reps"
                decimals={false}
                onChange={(n) => update((dd) => withEx(dd, k, (e2) => editSetReps(e2, i, n)))}
                onStep={(dir) => update((dd) => withEx(dd, k, (e2) => editSetReps(e2, i, (e2.sets[i]?.reps ?? 0) + dir)))}
                onEnter={() => onTick(k, i)}
              />
              <div className="mv-set-act">
                <button type="button" className={`mv-tick${s.done ? ' is-on' : ''}`} aria-pressed={s.done} aria-label={`Done, ${spoken}`} onClick={() => onTick(k, i)}>
                  <Icon name="check" size={20} />
                  <span>Done</span>
                </button>
                {s.warmup && !s.done ? (
                  <button type="button" className="icon-btn mv-x" aria-label={`Remove ${label.toLowerCase()} from ${name}`} onClick={() => update((dd) => withEx(dd, k, (e2) => removeWarmup(e2, i)))}>
                    <Icon name="close" size={16} />
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mv-lift-foot">
        <Button icon="plus" disabled={!canAdd} onClick={() => update((dd) => withEx(dd, k, (e2) => addWorkingSet(e2, pl ? pl.repMin : (info?.repRange[0] ?? 10))))}>
          Add a set
        </Button>
        {canRemove ? (
          <Button tone="ghost" onClick={() => update((dd) => withEx(dd, k, (e2) => removeLastSet(e2, p.requiredSets)))}>
            Remove last set
          </Button>
        ) : null}
        {!canAdd ? <span className="t-caption muted">{fmt('lift.setsCeiling', { max: MAX_SETS_PER_LIFT })}</span> : null}
        <span className="mv-spacer" />
        {onSwap ? (
          <Button tone="ghost" onClick={onSwap}>
            {copy['lift.more.swap']}
          </Button>
        ) : null}
        {onLater ? (
          <Button tone="ghost" onClick={onLater}>
            {copy['lift.swap.later']}
          </Button>
        ) : null}
        {onSkip ? (
          <ConfirmButton confirmLabel={`Skip ${name} today?`} onConfirm={onSkip}>
            Skip today
          </ConfirmButton>
        ) : null}
        {menu}
      </div>

      {info && (info.cues.length > 0 || info.commonMistake) ? (
        <details className="mv-howto">
          <summary>{copy['lift.howTo.collapsed']}</summary>
          {info.cues.length ? (
            <ul>
              {info.cues.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          ) : null}
          {info.commonMistake ? (
            <p>
              <strong>Common mistake: </strong>
              {info.commonMistake}
            </p>
          ) : null}
          <p className="muted t-caption">Equipment: {info.equipment}</p>
        </details>
      ) : null}
    </section>
  );
}

/** A lift's one-line summary (the app's row): what's done, and its weight. */
export function liftRowStatus(d: GymDraft, k: string): string {
  const x = exOf(d, k)!;
  const working = x.sets.filter((s) => !s.warmup);
  const done = working.filter((s) => s.done).length;
  const total = Math.max(prescription(d, k).requiredSets, working.length);
  const i = x.sets.findIndex((s) => !s.warmup);
  const w = i >= 0 ? setWeight(x, i) : 0;
  return `${done} of ${total} ${setsWord(total)}${w > 0 ? ` · ${formatWeight(w)} ${x.unit}` : ''}`;
}
