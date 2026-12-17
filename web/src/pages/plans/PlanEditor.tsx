/**
 * The plan editor, for `/plans/new` and `/plans/$id/edit`. One TanStack Form holds the whole plan
 * (TrainingPlanInput); days and lifts are array fields. TrainingPlanInput validates it, and each
 * issue shows on its field. Leaving with unsaved changes asks first.
 *
 * Layout: the plan's settings and its week strip on the right (first on a phone), the days and
 * their lifts on the left, and a save bar that stays in view.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { Link, useBlocker, useNavigate } from '@tanstack/react-router';
import { MAX_DAYS, MAX_LIFTS_PER_DAY, MAX_WEEKS, type PlanDay, type PlanLift, type TrainingPlanInput } from '../../data/plans/contract';
import { usePlanWrites } from '../../data/plans/mockApi';
import { useMe } from '../../data/store';
import { liftInfo } from '../../data/gym';
import { Button, Field, Input, Panel, Select, Stepper, TextArea, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { WeekStrip } from './PlanParts';
import { LiftPicker, type PickerMode } from './LiftPicker';
import { useReorder } from './useReorder';
import {
  areaText,
  cloneDay,
  liftName,
  newKey,
  newLift,
  plural,
  PROGRESSION_HINT,
  PROGRESSION_LABEL,
  rampText,
  repsText,
  restShort,
  restText,
  setsText,
  startWeightBasis,
  startWeightText,
  validatePlan,
  WEEKDAYS,
} from './planHelpers';
import './plans.css';

type Done = { id: string; name: string; revision: number };

function usePlanForm(initial: TrainingPlanInput, save: (v: TrainingPlanInput) => Promise<void>) {
  return useForm({
    defaultValues: initial,
    validators: {
      onSubmit: ({ value }) => {
        const issues = validatePlan(value);
        return issues.size ? { form: 'Fix the marked fields first.', fields: Object.fromEntries(issues) as never } : undefined;
      },
    },
    onSubmit: ({ value }) => save(value),
  });
}
type PlanForm = ReturnType<typeof usePlanForm>;

/** Spread n sessions over the week (0 = Sunday), as a starting suggestion. */
const SPREAD: Record<number, number[]> = { 1: [1], 2: [2, 5], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };

export function PlanEditor({ initial, documentId, title, intro }: { initial: TrainingPlanInput; documentId: string | null; title: string; intro?: ReactNode }) {
  const { create, update } = usePlanWrites();
  const { toast, fail } = useToast();
  const navigate = useNavigate();
  const me = useMe().data;
  const defaultUnit: 'kg' | 'lb' = me?.profile?.units === 'imperial' ? 'lb' : 'kg';
  const leaving = useRef(false);
  const [initialJson] = useState(() => JSON.stringify(initial));

  const form = usePlanForm(initial, async (value) => {
    leaving.current = true;
    try {
      let done: Done;
      if (documentId) {
        const row = await update.mutateAsync({ id: documentId, patch: value });
        done = { id: row.documentId, name: row.name, revision: row.revision };
        toast(`Plan saved: revision ${row.revision}`);
      } else {
        const { clientId: _c, ...rest } = value;
        const row = await create.mutateAsync(rest);
        done = { id: row.documentId, name: row.name, revision: row.revision };
        toast(`Plan created: ${row.name}`);
      }
      void navigate({ to: '/plans/$id', params: { id: done.id } });
    } catch (e) {
      leaving.current = false;
      fail(e);
    }
  });

  const values = useStore(form.store, (s) => s.values);
  const attempts = useStore(form.store, (s) => s.submissionAttempts);
  const submitting = useStore(form.store, (s) => s.isSubmitting);
  const issues = useMemo(() => validatePlan(values), [values]);
  const dirty = useMemo(() => JSON.stringify(values) !== initialJson, [values, initialJson]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current && !leaving.current,
    enableBeforeUnload: () => dirtyRef.current && !leaving.current,
    withResolver: true,
  });

  const [announce, setAnnounce] = useState('');
  const [editing, setEditing] = useState<{ di: number; key: string } | null>(null);
  const [picker, setPicker] = useState<({ di: number } & PickerMode) | null>(null);
  const [swapKey, setSwapKey] = useState<string | null>(null);

  /** An issue for a field, shown live once the user has changed something or tried to save. */
  const err = (name: string): string | null => (dirty || attempts > 0 ? (issues.get(name) ?? null) : null);

  const days = values.days;
  const issueList = [...issues.entries()];

  const focusSoon = (selector: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());

  /* ----- days ----- */
  const addDay = () => {
    const n = days.length + 1;
    form.pushFieldValue('days', { key: newKey('d'), name: `Day ${n}`, lifts: [], warmupMin: 5, finisherMin: 0 });
    if (values.weekdays) form.setFieldValue('weekdays', [...values.weekdays, (values.weekdays.at(-1)! + 2) % 7]);
    setAnnounce(`Day ${n} added`);
    focusSoon(`[data-anchor="day-${n - 1}-name"]`);
  };
  const duplicateDay = (di: number) => {
    const copy = cloneDay(days[di], `${days[di].name} copy`);
    void form.insertFieldValue('days', di + 1, copy);
    if (values.weekdays) {
      const w = [...values.weekdays];
      w.splice(di + 1, 0, (w[di] + 1) % 7);
      form.setFieldValue('weekdays', w);
    }
    setAnnounce(`${days[di].name} duplicated`);
  };
  const removeDay = (di: number) => {
    const removed = days[di];
    const weekday = values.weekdays?.[di];
    void form.removeFieldValue('days', di);
    if (values.weekdays) form.setFieldValue('weekdays', values.weekdays.filter((_, i) => i !== di));
    toast(`${removed.name} removed`, {
      label: 'Undo',
      run: () => {
        void form.insertFieldValue('days', di, removed);
        const cur = form.state.values.weekdays;
        if (cur && weekday !== undefined) {
          const w = [...cur];
          w.splice(di, 0, weekday);
          form.setFieldValue('weekdays', w);
        }
      },
    });
  };
  const moveDay = (di: number, to: number) => {
    form.moveFieldValues('days', di, to);
    setAnnounce(`${days[di].name} moved to day ${to + 1} of ${days.length}`);
    const dir = to < di ? (to === 0 ? 'down' : 'up') : to === days.length - 1 ? 'up' : 'down';
    focusSoon(`[data-day-move="${days[di].key}-${dir}"]`);
  };

  /* ----- lifts ----- */
  const liftsName = (di: number) => `days[${di}].lifts` as const;
  const removeLift = (di: number, li: number) => {
    const lift = days[di].lifts[li];
    const dayKey = days[di].key;
    void form.removeFieldValue(liftsName(di), li);
    toast(`${liftName(lift.exerciseId)} removed`, {
      label: 'Undo',
      run: () => {
        const at = form.state.values.days.findIndex((d) => d.key === dayKey);
        if (at >= 0) void form.insertFieldValue(liftsName(at), li, lift);
      },
    });
  };
  const moveLift = (di: number, from: number, to: number, focus?: 'up' | 'down') => {
    if (to < 0 || to >= days[di].lifts.length || from === to) return;
    const lift = days[di].lifts[from];
    form.moveFieldValues(liftsName(di), from, to);
    setAnnounce(`${liftName(lift.exerciseId)} moved to position ${to + 1} of ${days[di].lifts.length}`);
    if (focus) {
      const last = days[di].lifts.length - 1;
      const dir = focus === 'up' && to === 0 ? 'down' : focus === 'down' && to === last ? 'up' : focus;
      focusSoon(`[data-lift-move="${lift.key}-${dir}"]`);
    }
  };
  const moveLiftToDay = (di: number, li: number, target: number) => {
    const lift = days[di].lifts[li];
    setEditing(null);
    void form.removeFieldValue(liftsName(di), li);
    form.pushFieldValue(liftsName(target), lift);
    toast(`${liftName(lift.exerciseId)} moved to ${days[target].name}`);
  };
  const pick = (id: string) => {
    if (!picker) return;
    const di = picker.di;
    if (picker.kind === 'add') {
      form.pushFieldValue(liftsName(di), newLift(id));
      setAnnounce(`${liftName(id)} added to ${days[di].name}`);
      return;
    }
    const li = days[di].lifts.findIndex((l) => l.key === swapKey);
    if (li < 0) return;
    const before = days[di].lifts[li];
    form.setFieldValue(`days[${di}].lifts[${li}]`, { ...before, exerciseId: id, startWeight: null, progression: liftInfo(id)?.load === 'bodyweight' || liftInfo(id)?.load === 'band' ? 'reps' : before.progression });
    toast(`Swapped ${liftName(before.exerciseId)} for ${liftName(id)}${before.startWeight ? '. Start weight cleared' : ''}`, {
      label: 'Undo',
      run: () => {
        const d = form.state.values.days.findIndex((x) => x.lifts.some((l) => l.key === before.key));
        const l = d >= 0 ? form.state.values.days[d].lifts.findIndex((x) => x.key === before.key) : -1;
        if (l >= 0) form.setFieldValue(`days[${d}].lifts[${l}]`, before);
      },
    });
  };

  const editingAt = editing ? (() => {
    const di = editing.di;
    const li = days[di]?.lifts.findIndex((l) => l.key === editing.key) ?? -1;
    return li >= 0 ? { di, li, lift: days[di].lifts[li] } : null;
  })() : null;

  useEffect(() => {
    if (editing && !editingAt) setEditing(null);
  }, [editing, editingAt]);

  const cancelTo = documentId ? ({ to: '/plans/$id', params: { id: documentId } } as const) : ({ to: '/plans' } as const);

  return (
    <>
      <nav aria-label="Breadcrumb" className="pl-crumb">
        <Link to="/plans">
          <Icon name="back" size={16} /> Plans
        </Link>
      </nav>
      <PageHead title={title} sub={intro} />
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      <form
        className="pl-editor"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void form.handleSubmit().then(() => {
            if (form.state.submissionAttempts && validatePlan(form.state.values).size) focusSoon('.pl-fix summary');
          });
        }}
      >
        <aside className="pl-ed-side" aria-label="Plan settings">
          <section className="card pl-settings" aria-labelledby="pl-set-h">
            <h2 id="pl-set-h" className="pl-h3">
              The plan
            </h2>
            <form.Field name="name">
              {(f) => (
                <Field label="Name" error={err('name')}>
                  {(p) => <Input {...p} data-anchor="plan-name" value={f.state.value} maxLength={60} onBlur={f.handleBlur} onChange={(e) => f.handleChange(e.target.value)} />}
                </Field>
              )}
            </form.Field>

            <form.Field name="weeks">
              {(f) => (
                <div className="field">
                  <Stepper
                    label="Weeks"
                    value={f.state.value}
                    min={1}
                    max={MAX_WEEKS}
                    onChange={(v) => {
                      f.handleChange(v);
                      const lw = form.state.values.lighterWeeks.filter((w) => w <= v);
                      if (lw.length !== form.state.values.lighterWeeks.length) form.setFieldValue('lighterWeeks', lw);
                    }}
                  />
                  <p className="field-hint">A week is one pass through the days, in order. Up to {MAX_WEEKS} weeks.</p>
                  {err('weeks') ? <p className="field-error">{err('weeks')}</p> : null}
                </div>
              )}
            </form.Field>

            <form.Field name="weekdays">
              {(f) => (
                <div className="field">
                  <label className="pl-check">
                    <input
                      type="checkbox"
                      checked={f.state.value !== null}
                      onChange={(e) => f.handleChange(e.target.checked ? days.map((_, i) => (SPREAD[days.length] ?? [])[i] ?? i % 7) : null)}
                    />
                    <span>Suggest a weekday for each day</span>
                  </label>
                  <p className="field-hint">{f.state.value ? 'Pick them on each day below. Only a suggestion: any day still works.' : 'Off: train on whichever days suit you, in order.'}</p>
                  {err('weekdays') ? <p className="field-error">{err('weekdays')}</p> : null}
                </div>
              )}
            </form.Field>

            <LighterWeeks form={form} weeks={values.weeks} error={err('lighterWeeks')} />
            <SetRamp form={form} weeks={values.weeks} />
          </section>

          <section className="card pl-preview" aria-labelledby="pl-prev-h">
            <h2 id="pl-prev-h" className="pl-h3">
              Sets per week
            </h2>
            <WeekStrip plan={values} />
            <p className="muted t-label">
              {plural(values.weeks, 'week')} × {plural(days.length, 'day')} · {plural(days.reduce((n, d) => n + d.lifts.length, 0), 'lift')} in all
            </p>
          </section>
        </aside>

        <div className="pl-ed-main">
          <form.Field name="days" mode="array">
            {() => (
              <ol className="pl-ed-days" aria-label="Days, in the order they’re done">
                {days.map((day, di) => (
                  <li key={day.key} className="card pl-ed-day" aria-labelledby={`day-${di}-h`}>
                    <DayHeader
                      form={form}
                      day={day}
                      di={di}
                      count={days.length}
                      weekday={values.weekdays?.[di] ?? null}
                      err={err}
                      onMove={moveDay}
                      onDuplicate={() => duplicateDay(di)}
                      onRemove={() => removeDay(di)}
                    />
                    <DayLifts
                      form={form}
                      day={day}
                      di={di}
                      err={err}
                      onEdit={(key) => setEditing({ di, key })}
                      onSwap={(key, current) => {
                        setSwapKey(key);
                        setPicker({ di, kind: 'swap', dayName: day.name, current });
                      }}
                      onRemove={(li) => removeLift(di, li)}
                      onMove={(from, to, focus) => moveLift(di, from, to, focus)}
                      onAdd={() => setPicker({ di, kind: 'add', dayName: day.name })}
                    />
                  </li>
                ))}
              </ol>
            )}
          </form.Field>
          {err('days') ? <p className="field-error">{err('days')}</p> : null}
          <div className="pl-add-day">
            <Button icon="plus" onClick={addDay} disabled={days.length >= MAX_DAYS}>
              Add a day
            </Button>
            <span className="muted t-label">{days.length >= MAX_DAYS ? `At most ${MAX_DAYS} days.` : `${days.length} of ${MAX_DAYS} days.`}</span>
          </div>
        </div>

        <div className="pl-savebar" role="region" aria-label="Save">
          <div className="pl-savebar-status">
            {issueList.length && (dirty || attempts > 0) ? (
              <details className="pl-fix">
                <summary>
                  <Icon name="info" size={16} /> {plural(issueList.length, 'thing')} to fix
                </summary>
                <ul>
                  {issueList.slice(0, 8).map(([name, msg]) => (
                    <li key={name}>
                      <button type="button" className="pl-fix-link" onClick={() => goTo(name, values, setEditing)}>
                        {whereText(name, values)}: {msg}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <span className="muted t-label">{dirty ? 'Unsaved changes' : documentId ? 'No changes' : 'Not saved yet'}</span>
            )}
          </div>
          <div className="toolbar">
            <Link {...cancelTo} className="btn btn-ghost">
              Cancel
            </Link>
            <Button type="submit" tone="primary" busy={submitting} disabled={documentId !== null && !dirty}>
              {documentId ? 'Save plan' : 'Create plan'}
            </Button>
          </div>
        </div>
      </form>

      <LiftPanel
        form={form}
        at={editingAt}
        days={days}
        defaultUnit={defaultUnit}
        err={err}
        onClose={() => {
          const key = editing?.key;
          setEditing(null);
          if (key) focusSoon(`[data-lift-edit="${key}"]`);
        }}
        onSwap={() => {
          if (!editingAt) return;
          setSwapKey(editingAt.lift.key);
          const dayName = days[editingAt.di].name;
          setEditing(null);
          setPicker({ di: editingAt.di, kind: 'swap', dayName, current: editingAt.lift.exerciseId });
        }}
        onRemove={() => {
          if (!editingAt) return;
          setEditing(null);
          removeLift(editingAt.di, editingAt.li);
        }}
        onMoveToDay={(target) => editingAt && moveLiftToDay(editingAt.di, editingAt.li, target)}
      />

      <LiftPicker
        mode={picker}
        taken={picker ? (days[picker.di]?.lifts.map((l) => l.exerciseId) ?? []) : []}
        onPick={pick}
        onClose={() => {
          setPicker(null);
          setSwapKey(null);
        }}
      />

      <Panel
        open={blocker.status === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Leave without saving?"
        footer={
          <>
            <Button onClick={() => blocker.reset?.()}>Keep editing</Button>
            <Button tone="danger" onClick={() => blocker.proceed?.()}>
              Leave without saving
            </Button>
          </>
        }
      >
        <p>Your changes to {values.name.trim() || 'this plan'} aren’t saved. Leaving drops them.</p>
      </Panel>
    </>
  );
}

/* ---------- where an issue is, in words, and how to get there ---------- */

function whereText(name: string, v: TrainingPlanInput): string {
  const m = /^days\[(\d+)\](?:\.lifts\[(\d+)\])?/.exec(name);
  if (!m) return name === 'name' ? 'Name' : name === 'weekdays' ? 'Weekdays' : name === 'lighterWeeks' ? 'Lighter weeks' : 'Plan';
  const d = v.days[Number(m[1])];
  if (m[2] !== undefined) return `${d?.name ?? 'Day'}, ${liftName(d?.lifts[Number(m[2])]?.exerciseId ?? '')}`;
  return d?.name || `Day ${Number(m[1]) + 1}`;
}
function anchorFor(name: string, v: TrainingPlanInput): string {
  const m = /^days\[(\d+)\](?:\.lifts\[(\d+)\])?/.exec(name);
  if (!m) return 'plan-name';
  if (m[2] !== undefined) return `lift-${v.days[Number(m[1])]?.lifts[Number(m[2])]?.key ?? ''}`;
  return `day-${m[1]}-name`;
}
function goTo(name: string, v: TrainingPlanInput, setEditing: (e: { di: number; key: string }) => void) {
  const m = /^days\[(\d+)\]\.lifts\[(\d+)\]\.(\w+)/.exec(name);
  if (m) {
    const di = Number(m[1]);
    const key = v.days[di]?.lifts[Number(m[2])]?.key;
    if (key) return setEditing({ di, key });
  }
  const a = anchorFor(name, v);
  const el = a.startsWith('lift-') ? document.getElementById(a) : document.querySelector<HTMLElement>(`[data-anchor="${a}"]`);
  el?.scrollIntoView({ block: 'center' });
  el?.focus();
}

/* ---------- the plan's weeks: lighter weeks and the set ramp ---------- */

function LighterWeeks({ form, weeks, error }: { form: PlanForm; weeks: number; error: string | null }) {
  return (
    <form.Field name="lighterWeeks">
      {(f) => {
        const set = new Set(f.state.value);
        const toggle = (w: number) => f.handleChange(set.has(w) ? f.state.value.filter((x) => x !== w) : [...f.state.value, w].sort((a, b) => a - b));
        return (
          <fieldset className="pl-fieldset">
            <legend>Lighter weeks</legend>
            <p className="field-hint">One set fewer per lift and no optional sets, to recover.</p>
            <div className="pl-weekchips" role="group" aria-label="Lighter weeks">
              {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => (
                <button key={w} type="button" className="pl-weekchip num" aria-pressed={set.has(w)} aria-label={`Week ${w}`} onClick={() => toggle(w)}>
                  {w}
                </button>
              ))}
            </div>
            <div className="toolbar">
              <Button className="btn-sm" tone="ghost" disabled={weeks < 4} onClick={() => f.handleChange(Array.from({ length: Math.floor(weeks / 4) }, (_, i) => (i + 1) * 4))}>
                Every 4th week
              </Button>
              <Button className="btn-sm" tone="ghost" disabled={!f.state.value.length} onClick={() => f.handleChange([])}>
                None
              </Button>
            </div>
            {error ? <p className="field-error">{error}</p> : null}
          </fieldset>
        );
      }}
    </form.Field>
  );
}

const DELTAS = [-3, -2, -1, 0, 1, 2, 3];
const deltaText = (d: number) => (d === 0 ? 'As written' : d < 0 ? `${plural(-d, 'set')} fewer` : `${plural(d, 'set')} more`);

function SetRamp({ form, weeks }: { form: PlanForm; weeks: number }) {
  return (
    <form.Field name="weekSets" mode="array">
      {(f) => {
        const steps = f.state.value;
        const ramp = rampText({ weekSets: steps, weeks });
        return (
          <fieldset className="pl-fieldset">
            <legend>Week set ramp</legend>
            <p className="field-hint">Change every lift’s sets from a week on, to ease in or build up.</p>
            {steps.length ? (
              <ul className="pl-ramp">
                {steps.map((_, i) => (
                  <li key={i}>
                    <form.Field name={`weekSets[${i}].fromWeek`}>
                      {(ff) => (
                        <label className="pl-inline">
                          <span>From week</span>
                          <Select value={ff.state.value} onChange={(e) => ff.handleChange(Number(e.target.value))} aria-label={`Step ${i + 1}: from week`}>
                            {Array.from({ length: Math.max(weeks, ff.state.value) }, (_, w) => w + 1).map((w) => (
                              <option key={w} value={w}>
                                {w}
                              </option>
                            ))}
                          </Select>
                        </label>
                      )}
                    </form.Field>
                    <form.Field name={`weekSets[${i}].setsDelta`}>
                      {(ff) => (
                        <Select value={ff.state.value} onChange={(e) => ff.handleChange(Number(e.target.value))} aria-label={`Step ${i + 1}: sets per lift`}>
                          {DELTAS.map((d) => (
                            <option key={d} value={d}>
                              {deltaText(d)}
                            </option>
                          ))}
                        </Select>
                      )}
                    </form.Field>
                    <button type="button" className="icon-btn" aria-label={`Remove step ${i + 1}`} onClick={() => void f.removeValue(i)}>
                      <Icon name="close" size={18} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="t-label pl-ramp-text">{ramp ? `${ramp}.` : 'The same sets every week.'}</p>
            <div className="toolbar">
              <Button className="btn-sm" tone="ghost" icon="plus" disabled={steps.length >= MAX_WEEKS} onClick={() => f.pushValue({ fromWeek: Math.min(weeks, (steps.at(-1)?.fromWeek ?? 0) + 1), setsDelta: 0 })}>
                Add a step
              </Button>
              <Button
                className="btn-sm"
                tone="ghost"
                onClick={() =>
                  f.handleChange([
                    { fromWeek: 1, setsDelta: -1 },
                    { fromWeek: 2, setsDelta: 0 },
                  ])
                }
              >
                Ease in: week 1 lighter
              </Button>
            </div>
          </fieldset>
        );
      }}
    </form.Field>
  );
}

/* ---------- a day ---------- */

type Err = (name: string) => string | null;

function DayHeader({
  form,
  day,
  di,
  count,
  weekday,
  err,
  onMove,
  onDuplicate,
  onRemove,
}: {
  form: PlanForm;
  day: PlanDay;
  di: number;
  count: number;
  weekday: number | null;
  err: Err;
  onMove: (from: number, to: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <header className="pl-ed-dayhead">
      <div className="pl-ed-daytitle">
        <span className="pl-daynum num" aria-hidden="true">
          {di + 1}
        </span>
        <h3 id={`day-${di}-h`} className="sr-only">
          Day {di + 1}: {day.name}
        </h3>
        <form.Field name={`days[${di}].name`}>
          {(f) => (
            <Field label={`Day ${di + 1} name`} error={err(`days[${di}].name`)}>
              {(p) => <Input {...p} data-anchor={`day-${di}-name`} value={f.state.value} maxLength={40} onBlur={f.handleBlur} onChange={(e) => f.handleChange(e.target.value)} />}
            </Field>
          )}
        </form.Field>
      </div>
      <div className="pl-ed-dayopts">
        {weekday !== null ? (
          <form.Field name={`weekdays[${di}]`}>
            {(f) => (
              <Field label="Suggested weekday">
                {(p) => (
                  <Select {...p} value={f.state.value ?? 1} onChange={(e) => f.handleChange(Number(e.target.value))}>
                    {WEEKDAYS.map((w, i) => (
                      <option key={w} value={i}>
                        {w}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </form.Field>
        ) : null}
        <form.Field name={`days[${di}].warmupMin`}>
          {(f) => (
            <Field label="Warm-up cardio" error={err(`days[${di}].warmupMin`)}>
              {(p) => (
                <Select {...p} value={f.state.value} onChange={(e) => f.handleChange(Number(e.target.value))}>
                  {[0, 3, 5, 8, 10, 15, 20, 30].map((m) => (
                    <option key={m} value={m}>
                      {m ? `${m} min` : 'None'}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </form.Field>
        <form.Field name={`days[${di}].finisherMin`}>
          {(f) => (
            <Field label="Finisher" error={err(`days[${di}].finisherMin`)}>
              {(p) => (
                <Select {...p} value={f.state.value} onChange={(e) => f.handleChange(Number(e.target.value))}>
                  {[0, 5, 10, 15, 20, 30, 45, 60].map((m) => (
                    <option key={m} value={m}>
                      {m ? `${m} min` : 'None'}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </form.Field>
      </div>
      <div className="pl-ed-dayactions" role="group" aria-label={`${day.name || `Day ${di + 1}`}: move, duplicate or remove`}>
        <Button className="btn-sm" tone="ghost" data-day-move={`${day.key}-up`} disabled={di === 0} onClick={() => onMove(di, di - 1)}>
          <span aria-hidden="true">↑</span> Move up
        </Button>
        <Button className="btn-sm" tone="ghost" data-day-move={`${day.key}-down`} disabled={di === count - 1} onClick={() => onMove(di, di + 1)}>
          <span aria-hidden="true">↓</span> Move down
        </Button>
        <Button className="btn-sm" tone="ghost" icon="copy" disabled={count >= MAX_DAYS} onClick={onDuplicate}>
          Duplicate
        </Button>
        <Button
          className="btn-sm"
          tone={armed ? 'danger' : 'ghost'}
          icon="trash"
          disabled={count <= 1}
          onBlur={() => setArmed(false)}
          onKeyDown={(e) => e.key === 'Escape' && setArmed(false)}
          onClick={() => (armed || day.lifts.length === 0 ? (setArmed(false), onRemove()) : setArmed(true))}
        >
          {armed ? 'Remove day?' : 'Remove'}
        </Button>
      </div>
    </header>
  );
}

function DayLifts({
  form,
  day,
  di,
  err,
  onEdit,
  onSwap,
  onRemove,
  onMove,
  onAdd,
}: {
  form: PlanForm;
  day: PlanDay;
  di: number;
  err: Err;
  onEdit: (key: string) => void;
  onSwap: (key: string, current: string) => void;
  onRemove: (li: number) => void;
  onMove: (from: number, to: number, focus?: 'up' | 'down') => void;
  onAdd: () => void;
}) {
  const { listRef, handleProps, itemStyle, dragging } = useReorder((from, to) => onMove(from, to));
  const listErr = err(`days[${di}].lifts`);
  const sets = day.lifts.reduce((n, l) => n + l.sets + l.optionalSets, 0);
  return (
    <form.Field name={`days[${di}].lifts`} mode="array">
      {() => (
        <div className="pl-ed-lifts">
          {day.lifts.length ? (
            <ol ref={listRef} className={`pl-ed-liftlist${dragging !== null ? ' is-dragging' : ''}`} aria-label={`Lifts in ${day.name || `day ${di + 1}`}`}>
              {day.lifts.map((l, li) => (
                <LiftRow
                  key={l.key}
                  lift={l}
                  li={li}
                  count={day.lifts.length}
                  error={[...['sets', 'optionalSets', 'repMin', 'repMax', 'restSec', 'startWeight.weight', 'startWeight', 'note', 'exerciseId'].map((k) => err(`days[${di}].lifts[${li}].${k}`))].find(Boolean) ?? null}
                  style={itemStyle(li)}
                  dragging={dragging === li}
                  handle={handleProps(li)}
                  onEdit={() => onEdit(l.key)}
                  onSwap={() => onSwap(l.key, l.exerciseId)}
                  onRemove={() => onRemove(li)}
                  onUp={() => onMove(li, li - 1, 'up')}
                  onDown={() => onMove(li, li + 1, 'down')}
                />
              ))}
            </ol>
          ) : (
            <p className="pl-ed-nolifts muted">No lifts yet. Add the first one.</p>
          )}
          {listErr ? <p className="field-error">{listErr}</p> : null}
          <div className="pl-ed-liftfoot">
            <Button icon="plus" onClick={onAdd} disabled={day.lifts.length >= MAX_LIFTS_PER_DAY}>
              Add a lift
            </Button>
            <span className="muted t-label">
              {plural(day.lifts.length, 'lift')} · {plural(sets, 'set')} as written
            </span>
          </div>
        </div>
      )}
    </form.Field>
  );
}

function LiftRow({
  lift: l,
  li,
  count,
  error,
  style,
  dragging,
  handle,
  onEdit,
  onSwap,
  onRemove,
  onUp,
  onDown,
}: {
  lift: PlanLift;
  li: number;
  count: number;
  error: string | null;
  style: React.CSSProperties | undefined;
  dragging: boolean;
  handle: ReturnType<ReturnType<typeof useReorder>['handleProps']>;
  onEdit: () => void;
  onSwap: () => void;
  onRemove: () => void;
  onUp: () => void;
  onDown: () => void;
}) {
  const name = liftName(l.exerciseId);
  const sw = startWeightText(l);
  return (
    <li data-reorder-item className={`pl-ed-lift${dragging ? ' dragging' : ''}${error ? ' has-error' : ''}`} style={style} id={`lift-${l.key}`}>
      <span className="pl-handle" title="Drag to reorder" {...handle}>
        <Icon name="drag" size={20} />
      </span>
      <span className="pl-idx num" aria-hidden="true">
        {li + 1}
      </span>
      <div className="pl-ed-liftmain">
        <button type="button" className="pl-ed-liftname" onClick={onEdit} data-lift-edit={l.key}>
          <span className="title">{name}</span>
          <span className="muted t-label">{areaText(l.exerciseId)}</span>
        </button>
        <p className="pl-ed-liftsum">
          <span className="num">{setsText(l.sets, l.optionalSets)}</span>
          <span className="num">{repsText(l)} reps</span>
          <span className="num">{restShort(l.restSec)} rest</span>
          {l.warmup ? <span>Warm-up set</span> : null}
          <span>{PROGRESSION_LABEL[l.progression]}</span>
          {sw ? <span>Start {sw}</span> : null}
        </p>
        {l.note ? <p className="pl-note">{l.note}</p> : null}
        {error ? <p className="field-error">{error}</p> : null}
      </div>
      <div className="pl-ed-liftactions" role="group" aria-label={`${name}: actions`}>
        <Button className="btn-sm" tone="ghost" onClick={onEdit} aria-label={`Edit ${name}`}>
          Edit
        </Button>
        <Button className="btn-sm" tone="ghost" onClick={onSwap} aria-label={`Swap ${name}`}>
          Swap
        </Button>
        <button type="button" className="icon-btn" data-lift-move={`${l.key}-up`} aria-label={`Move ${name} up`} disabled={li === 0} onClick={onUp}>
          <span aria-hidden="true">↑</span>
        </button>
        <button type="button" className="icon-btn" data-lift-move={`${l.key}-down`} aria-label={`Move ${name} down`} disabled={li === count - 1} onClick={onDown}>
          <span aria-hidden="true">↓</span>
        </button>
        <button type="button" className="icon-btn" aria-label={`Remove ${name}`} onClick={onRemove}>
          <Icon name="trash" size={18} />
        </button>
      </div>
    </li>
  );
}

/* ---------- one lift, in full, in a panel ---------- */

const REST_PRESETS = [45, 60, 90, 120, 180];

function LiftPanel({
  form,
  at,
  days,
  defaultUnit,
  err,
  onClose,
  onSwap,
  onRemove,
  onMoveToDay,
}: {
  form: PlanForm;
  at: { di: number; li: number; lift: PlanLift } | null;
  days: PlanDay[];
  defaultUnit: 'kg' | 'lb';
  err: Err;
  onClose: () => void;
  onSwap: () => void;
  onRemove: () => void;
  onMoveToDay: (target: number) => void;
}) {
  const [target, setTarget] = useState<number>(-1);
  const info = at ? liftInfo(at.lift.exerciseId) : null;
  const basis = at ? startWeightBasis(at.lift.exerciseId) : null;
  const p = at ? (`days[${at.di}].lifts[${at.li}]` as const) : null;
  const others = at ? days.map((d, i) => ({ d, i })).filter(({ d, i }) => i !== at.di && !d.lifts.some((l) => l.exerciseId === at.lift.exerciseId) && d.lifts.length < MAX_LIFTS_PER_DAY) : [];

  return (
    <Panel
      open={at !== null}
      onClose={() => {
        setTarget(-1);
        onClose();
      }}
      title={at ? liftName(at.lift.exerciseId) : 'Lift'}
      footer={
        <>
          <Button tone="ghost" icon="trash" onClick={onRemove}>
            Remove lift
          </Button>
          <Button tone="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {at && p ? (
        <>
          <div className="pl-lp-head">
            <p className="muted">
              {[areaText(at.lift.exerciseId), info?.equipment, days[at.di].name].filter(Boolean).join(' · ')}
            </p>
            <Button className="btn-sm" onClick={onSwap}>
              Swap lift
            </Button>
          </div>

          <fieldset className="pl-fieldset">
            <legend>Sets</legend>
            <div className="pl-row2">
              <form.Field name={`${p}.sets`}>
                {(f) => <Stepper label="Sets" value={f.state.value} min={1} max={10} onChange={f.handleChange} />}
              </form.Field>
              <form.Field name={`${p}.optionalSets`}>
                {(f) => <Stepper label="Optional" value={f.state.value} min={0} max={3} onChange={f.handleChange} />}
              </form.Field>
            </div>
            <p className="field-hint">Optional sets are offered after the others, for a day you feel good. The week ramp and lighter weeks change these per week.</p>
            {err(`${p}.sets`) || err(`${p}.optionalSets`) ? <p className="field-error">{err(`${p}.sets`) ?? err(`${p}.optionalSets`)}</p> : null}
          </fieldset>

          <form.Subscribe selector={(st) => st.values.weeks}>
            {(weeks) => (
              <form.Field name={`${p}.byWeek` as `days[0].lifts[0].byWeek`}>
                {(f) => (
                  <ByWeekEditor
                    weeks={weeks}
                    value={(f.state.value as LiftWeek[] | undefined) ?? []}
                    onChange={(v) => f.handleChange((v.length ? v : undefined) as never)}
                    error={err(`${p}.byWeek`)}
                  />
                )}
              </form.Field>
            )}
          </form.Subscribe>

          <fieldset className="pl-fieldset">
            <legend>Reps</legend>
            <div className="pl-row2">
              <form.Field name={`${p}.repMin`}>
                {(f) => <Stepper label="From" value={f.state.value} min={1} max={50} onChange={f.handleChange} />}
              </form.Field>
              <form.Field name={`${p}.repMax`}>
                {(f) => <Stepper label="To" value={f.state.value} min={1} max={50} onChange={f.handleChange} />}
              </form.Field>
            </div>
            {info ? (
              <p className="field-hint">
                The library suggests {info.repRange[0]}–{info.repRange[1]} for this lift.
              </p>
            ) : null}
            {err(`${p}.repMax`) || err(`${p}.repMin`) ? <p className="field-error">{err(`${p}.repMax`) ?? err(`${p}.repMin`)}</p> : null}
          </fieldset>

          <form.Field name={`${p}.restSec`}>
            {(f) => (
              <fieldset className="pl-fieldset">
                <legend>Rest between sets</legend>
                <Stepper label="Rest" value={f.state.value} step={15} min={15} max={600} unit="s" onChange={f.handleChange} />
                <div className="pl-presets" role="group" aria-label="Rest presets">
                  {REST_PRESETS.map((s) => (
                    <button key={s} type="button" className="pl-weekchip" aria-pressed={f.state.value === s} onClick={() => f.handleChange(s)}>
                      {restText(s)}
                    </button>
                  ))}
                </div>
                {err(`${p}.restSec`) ? <p className="field-error">{err(`${p}.restSec`)}</p> : null}
              </fieldset>
            )}
          </form.Field>

          <form.Field name={`${p}.warmup`}>
            {(f) => (
              <label className="pl-check">
                <input type="checkbox" checked={f.state.value} onChange={(e) => f.handleChange(e.target.checked)} />
                <span>
                  Warm-up set
                  <span className="field-hint">Light warm-up set first, about half weight.</span>
                </span>
              </label>
            )}
          </form.Field>

          <form.Field name={`${p}.progression`}>
            {(f) => (
              <fieldset className="pl-fieldset">
                <legend>Progression</legend>
                {(['double', 'reps', 'none'] as const).map((k) => (
                  <label key={k} className="pl-radio">
                    <input type="radio" name={`prog-${at.lift.key}`} checked={f.state.value === k} onChange={() => f.handleChange(k)} />
                    <span>
                      {PROGRESSION_LABEL[k]}
                      <span className="field-hint">{PROGRESSION_HINT[k]}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </form.Field>

          <form.Field name={`${p}.startWeight`}>
            {(f) => {
              const sw = f.state.value;
              return (
                <fieldset className="pl-fieldset">
                  <legend>Start weight</legend>
                  {basis?.kind === 'none' ? (
                    <p className="field-hint">{basis.hint}</p>
                  ) : (
                    <>
                      <label className="pl-check">
                        <input type="checkbox" checked={sw !== null} onChange={(e) => f.handleChange(e.target.checked ? { weight: 0, unit: defaultUnit } : null)} />
                        <span>Set a start weight</span>
                      </label>
                      {sw ? (
                        <div className="pl-weightrow">
                          <Field label={basis?.kind === 'help' ? 'Help' : 'Weight'} error={err(`${p}.startWeight.weight`)} hint={basis?.short ? `Means: ${basis.short}` : undefined}>
                            {(fp) => (
                              <Input
                                {...fp}
                                inputMode="decimal"
                                defaultValue={sw.weight || ''}
                                key={`${at.lift.key}-${at.lift.exerciseId}`}
                                onChange={(e) => {
                                  const n = Number(e.target.value.replace(',', '.'));
                                  f.handleChange({ ...sw, weight: e.target.value.trim() === '' ? 0 : Number.isFinite(n) ? n : -1 });
                                }}
                              />
                            )}
                          </Field>
                          <Field label="Unit">
                            {(fp) => (
                              <Select {...fp} value={sw.unit} onChange={(e) => f.handleChange({ ...sw, unit: e.target.value as 'kg' | 'lb' })}>
                                <option value="kg">kg</option>
                                <option value="lb">lb</option>
                              </Select>
                            )}
                          </Field>
                        </div>
                      ) : null}
                      <p className="field-hint">
                        {basis?.hint}
                                              </p>
                    </>
                  )}
                </fieldset>
              );
            }}
          </form.Field>

          <form.Field name={`${p}.note`}>
            {(f) => (
              <Field label="Note" hint={`${(f.state.value ?? '').length} of 200`} error={err(`${p}.note`)}>
                {(fp) => <TextArea {...fp} value={f.state.value ?? ''} maxLength={200} placeholder="Seat height 4, slow on the way down" onChange={(e) => f.handleChange(e.target.value ? e.target.value : null)} />}
              </Field>
            )}
          </form.Field>

          {others.length ? (
            <fieldset className="pl-fieldset">
              <legend>Move to another day</legend>
              <div className="pl-weightrow">
                <Select aria-label="Day to move it to" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
                  <option value={-1}>Pick a day</option>
                  {others.map(({ d, i }) => (
                    <option key={d.key} value={i}>
                      {d.name || `Day ${i + 1}`}
                    </option>
                  ))}
                </Select>
                <Button disabled={target < 0} onClick={() => (onMoveToDay(target), setTarget(-1))}>
                  Move
                </Button>
              </div>
            </fieldset>
          ) : null}
        </>
      ) : null}
    </Panel>
  );
}

type LiftWeek = { fromWeek: number; sets: number; optionalSets: number };

/**
 * This lift's own sets from a week on (training-plans.md §2a, `byWeek`): each step replaces the
 * lift's sets from its week, and the plan's week ramp then doesn't apply to this lift.
 */
function ByWeekEditor({ weeks, value, onChange, error }: { weeks: number; value: LiftWeek[]; onChange: (v: LiftWeek[]) => void; error: string | null }) {
  const sorted = [...value].sort((a, b) => a.fromWeek - b.fromWeek);
  const free = Array.from({ length: weeks }, (_, i) => i + 1).filter((w) => !value.some((x) => x.fromWeek === w));
  const set = (i: number, patch: Partial<LiftWeek>) => onChange(sorted.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <fieldset className="pl-fieldset">
      <legend>Sets by week</legend>
      {sorted.length ? (
        <ul className="pl-ramp">
          {sorted.map((x, i) => (
            <li key={x.fromWeek}>
              <label className="pl-inline">
                <span>From week</span>
                <Select value={x.fromWeek} onChange={(e) => set(i, { fromWeek: Number(e.target.value) })} aria-label={`Change ${i + 1}: from week`}>
                  {[x.fromWeek, ...free].sort((a, b) => a - b).map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </Select>
              </label>
              <button type="button" className="icon-btn" aria-label={`Remove change ${i + 1}`} onClick={() => onChange(sorted.filter((_, j) => j !== i))}>
                <Icon name="close" size={18} />
              </button>
              <div className="pl-row2 pl-byweek-steps">
                <Stepper label="Sets" value={x.sets} min={1} max={10 - x.optionalSets} onChange={(v) => set(i, { sets: v })} />
                <Stepper label="Optional" value={x.optionalSets} min={0} max={Math.min(3, 10 - x.sets)} onChange={(v) => set(i, { optionalSets: v })} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="field-hint">
        {sorted.length
          ? 'From each week shown, this lift uses these sets instead of the ones above, and the plan’s week ramp doesn’t change it.'
          : 'Change this lift’s sets from a week on, for example one set in week 1, then two.'}
      </p>
      {free.length ? (
        <Button className="btn-sm" icon="plus" onClick={() => onChange([...sorted, { fromWeek: free[0], sets: sorted.at(-1)?.sets ?? 2, optionalSets: sorted.at(-1)?.optionalSets ?? 0 }])}>
          Add a change
        </Button>
      ) : null}
      {error ? <p className="field-error">{error}</p> : null}
    </fieldset>
  );
}
