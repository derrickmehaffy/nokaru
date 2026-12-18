import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { weeklySetsByMuscle } from '@nokaru/shared/gym/muscles';
import type { Gym, WorkoutSession } from '@nokaru/shared/schemas';
import { formatLong, formatMedium, formatTime } from '../../data/dates';
import { weightBasisOf, weightBasisText } from '../../data/gym';
import { useWrites } from '../../data/store';
import { Icon } from '../../ui/Icon';
import { Button, ConfirmButton, Empty, Field, Input, Panel, Stepper, TextArea, useToast } from '../../ui/kit';
import { Card, PageHead } from '../../ui/parts';
import { EFFORT_CHIPS, fromLocalInput, toLocalInput } from './model';
import { MuscleBars } from './MuscleBars';
import {
  addEditSet,
  buildReview,
  canAddSet,
  canRemove,
  CARDIO_NAME,
  editChanged,
  editedSets,
  editLifts,
  num,
  outcomeText,
  personalBests,
  removeEditSet,
  reviewCopy,
  setEditReps,
  setEditWeight,
  startEdit,
  toggleEditDone,
  toggleEditWarmup,
  totalsLine,
  weightedLift,
  type ReviewItem,
  type SessionEdit,
} from './review';
import { useDays } from './useDays';
import './history.css';

type SessionRow = WorkoutSession & { documentId: string; updatedAt: string };

/** The nearest chip's word for a 0–10 rating (activity/effort.ts chipFor). */
export function effortWord(e: number): string {
  let best: (typeof EFFORT_CHIPS)[number] = EFFORT_CHIPS[0];
  for (const c of EFFORT_CHIPS) if (Math.abs(c.value - e) < Math.abs(best.value - e)) best = c;
  return best.label;
}

export function SessionPage() {
  const { id } = useParams({ from: '/history/session/$id' });
  const { rows, gyms } = useDays();
  const row = rows.sessions.find((s) => (s as SessionRow).documentId === id || s.clientId === id) as SessionRow | undefined;
  const [edit, setEdit] = useState<SessionEdit | null>(null);
  const [details, setDetails] = useState(false);
  const { update, remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const review = useMemo(() => (row ? buildReview(row) : null), [row]);
  const pbs = useMemo(() => (row ? (personalBests(rows.sessions).get(row.documentId) ?? new Set<string>()) : new Set<string>()), [rows.sessions, row]);
  const muscles = useMemo(() => (row ? weeklySetsByMuscle([{ ...row, deletedAt: null }], row.localDate, row.localDate) : null), [row]);

  if (!row || !review) {
    return (
      <>
        <Link to="/history" className="back-link">
          <Icon name="back" size={18} /> History
        </Link>
        <PageHead title="Gym session" />
        <Empty title="This session isn’t here" action={<Link to="/history">Back to history</Link>}>
          It may have been deleted.
        </Empty>
      </>
    );
  }

  const gym = row.gymId ? (gyms.find((g) => g.documentId === row.gymId) as Gym | undefined) : undefined;
  const plates = row.gymId ? (gym ? (gym.plates ?? null) : undefined) : undefined;
  const basis = (variant: string) => weightBasisText(weightBasisOf(variant, plates));
  const title = review.walkOnly ? reviewCopy.walk : reviewCopy.title;

  const saveSets = async () => {
    if (!edit || !row.endedAt) return;
    if (!editChanged(edit)) {
      setEdit(null);
      return;
    }
    const before = row.sets;
    setBusy(true);
    try {
      await update('workout-sessions', row.documentId, { sets: editedSets(edit, row.sets ?? [], row.endedAt) });
      setEdit(null);
      toast('Sets saved', { label: 'Undo', run: () => void update('workout-sessions', row.documentId, { sets: before }).catch(fail) });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    setBusy(true);
    try {
      await remove('workout-sessions', row.documentId);
      toast('Session deleted', { label: 'Undo', run: () => void restore('workout-sessions', row).catch(fail) });
      void navigate({ to: '/history/$date', params: { date: row.localDate } });
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };

  const where = row.gymId ? (gym ? `At ${gym.name}` : 'At a removed gym') : null;

  return (
    <>
      <Link to="/history/$date" params={{ date: row.localDate }} className="back-link">
        <Icon name="back" size={18} /> {formatMedium(row.localDate)}
      </Link>
      <PageHead
        title={title}
        sub={[formatLong(row.localDate), row.routineName ? row.routineName : `Week ${review.week} · session ${row.sequenceNo}`, where].filter(Boolean).join(' · ')}
        actions={
          edit ? null : (
            <>
              {!review.walkOnly ? (
                <Button icon="edit" tone="primary" onClick={() => setEdit(startEdit(row))} disabled={!row.endedAt} title={row.endedAt ? undefined : 'This session isn’t finished yet'}>
                  Edit sets
                </Button>
              ) : null}
              <Button onClick={() => setDetails(true)}>Edit details</Button>
              <ConfirmButton confirmLabel="Delete this session" onConfirm={del} busy={busy}>
                <Icon name="trash" size={18} /> Delete
              </ConfirmButton>
            </>
          )
        }
      />
      <div className="split">
        <div className="stack">
          {review.walkOnly ? null : edit ? (
            <EditCard edit={edit} setEdit={setEdit} basis={basis} />
          ) : (
            <Card title="Lifts">
              {review.items.map((it) => (
                <LiftReview key={it.slot} it={it} pb={it.kind === 'exercise' && pbs.has(it.exerciseId)} basis={basis} />
              ))}
            </Card>
          )}
          {edit ? (
            <div className="edit-bar" role="region" aria-label="Save or cancel the edit">
              <span className="t-label muted">{editChanged(edit) ? 'Unsaved changes' : 'No changes yet'}</span>
              <div className="toolbar">
                {editChanged(edit) ? (
                  <ConfirmButton confirmLabel="Discard changes" onConfirm={() => setEdit(null)}>
                    Cancel
                  </ConfirmButton>
                ) : (
                  <Button tone="ghost" onClick={() => setEdit(null)}>
                    Cancel
                  </Button>
                )}
                <Button tone="primary" icon="check" busy={busy} onClick={saveSets}>
                  Save sets
                </Button>
              </div>
            </div>
          ) : null}
        </div>
        <aside className="stack sticky" aria-label="Session summary">
          <Card title="Summary">
            <dl className="facts">
              <div>
                <dt>Time</dt>
                <dd>{row.endedAt ? `${formatTime(row.startedAt)} – ${formatTime(row.endedAt)} · ${review.minutes} min` : `Started ${formatTime(row.startedAt)} · not finished`}</dd>
              </div>
              {!review.walkOnly ? (
                <div>
                  <dt>Done</dt>
                  <dd>{totalsLine(review)}</dd>
                </div>
              ) : null}
              {(row.cardio ?? []).map((c, i) => (
                <div key={i}>
                  <dt>{CARDIO_NAME[c.kind]}</dt>
                  <dd>
                    {num(Math.round(c.minutes * 10) / 10)} min
                    {c.inclinePct != null ? ` · incline ${num(c.inclinePct)}%` : ''}
                    {c.speed != null ? ` · speed ${num(c.speed)}` : ''}
                    {c.enrichment?.avgHr != null ? ` · avg ${c.enrichment.avgHr} bpm` : ''}
                  </dd>
                </div>
              ))}
              <div>
                <dt>Effort</dt>
                <dd>{row.effort != null ? `${row.effort} · ${effortWord(row.effort)}` : <span className="muted">Not rated</span>}</dd>
              </div>
              {row.enrichment && (row.enrichment.avgHr != null || row.enrichment.activeKcal != null) ? (
                <div>
                  <dt>From your watch</dt>
                  <dd>
                    {[row.enrichment.avgHr != null ? `avg ${row.enrichment.avgHr} bpm` : null, row.enrichment.maxHr != null ? `max ${row.enrichment.maxHr}` : null, row.enrichment.activeKcal != null ? `${Math.round(row.enrichment.activeKcal)} kcal, estimated` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </dd>
                </div>
              ) : null}
            </dl>
            {row.notes ? (
              <div style={{ marginTop: 12 }}>
                <h3 className="t-label muted">Notes</h3>
                <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{row.notes}</p>
              </div>
            ) : null}
          </Card>
          {muscles && !review.walkOnly ? (
            <Card title="Muscles worked">
              <MuscleBars data={muscles} caption="Working sets per muscle in this session" />
              <p className="muted t-caption" style={{ margin: '10px 0 0' }}>
                A set counts fully for the muscles a lift mainly works, and as half for the ones it also works. Warm-ups don’t count.
              </p>
            </Card>
          ) : null}
        </aside>
      </div>
      <DetailsPanel open={details} onClose={() => setDetails(false)} row={row} />
    </>
  );
}

function LiftReview({ it, pb, basis }: { it: ReviewItem; pb: boolean; basis: (variant: string) => string | null }) {
  const outcome = outcomeText(it.outcome);
  if (it.kind === 'skipped') {
    return (
      <section className="lift" aria-label={`${it.name}, skipped`}>
        <div className="lift-head">
          <div>
            <h3 className="muted">{it.name}</h3>
            <div className="lift-tags">
              <span className="chip">{outcome ?? reviewCopy.skipped}</span>
              {it.added ? <span className="chip">{reviewCopy.added}</span> : null}
            </div>
          </div>
        </div>
      </section>
    );
  }
  const b = basis(it.exerciseId);
  return (
    <section className="lift" aria-label={`${it.name}, ${it.done} of ${it.total} sets done`}>
      <div className="lift-head">
        <div>
          <h3>{it.name}</h3>
          <div className="lift-tags">
            {it.doneAs ? (
              <span className="chip accent">
                {reviewCopy.doneAs} {it.doneAs}
              </span>
            ) : null}
            {it.added ? <span className="chip">{reviewCopy.added}</span> : null}
            {outcome ? <span className="chip">{outcome}</span> : null}
            {b ? <span className="chip">Weight {b}</span> : null}
            {pb ? <span className="chip pb">{reviewCopy.pb}</span> : null}
          </div>
        </div>
        <span className="num muted">
          {it.done} of {it.total}
        </span>
      </div>
      <ul className="sets">
        {it.sets.map((s, i) => (
          <li key={i} className={s.done ? undefined : 'not-done'}>
            <span className="set-label">
              {s.label}
              {s.eased ? ' · lighter' : ''}
            </span>
            <span className="set-text">{s.text}</span>
            <span className="t-caption muted">{it.doneAs && it.doneAs.includes(' + ') && !s.warmup ? s.variant : ''}</span>
            {s.hr ? <span className="set-hr">{s.hr}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EditCard({ edit, setEdit, basis }: { edit: SessionEdit; setEdit: (e: SessionEdit) => void; basis: (variant: string) => string | null }) {
  return (
    <Card title="Edit sets">
      <p className="muted t-label" style={{ margin: '0 0 8px' }}>
        Change a set’s weight, reps or whether it was done. Saving replaces this session’s sets.
      </p>
      {editLifts(edit).map((l) => {
        const weighted = weightedLift(l.variant);
        const b = basis(l.variant);
        let n = 0;
        return (
          <section key={l.exerciseId} className="lift" aria-labelledby={`edit-${l.exerciseId}`}>
            <div className="lift-head">
              <div>
                <h3 id={`edit-${l.exerciseId}`}>{l.name}</h3>
                {b ? <div className="t-caption muted">Weight {b}</div> : null}
              </div>
              <Button icon="plus" onClick={() => setEdit(addEditSet(edit, l.exerciseId))} disabled={!canAddSet(edit, l.exerciseId)}>
                Add a set
              </Button>
            </div>
            <ul className="edit-sets">
              {l.sets.map((s) => {
                const label = s.warmup ? 'Warm‑up' : `Set ${++n}`;
                const name = `${l.name} ${label.toLowerCase()}`;
                return (
                  <li key={s.key} className="edit-set">
                    <span className="set-label">{label}</span>
                    {weighted ? <Stepper label="Weight" value={s.weight} step={s.unit === 'kg' ? 2.5 : 5} decimals={2} max={2000} unit={s.unit} onChange={(w) => setEdit(setEditWeight(edit, s.key, w))} /> : null}
                    <Stepper label="Reps" value={s.reps} max={50} onChange={(r) => setEdit(setEditReps(edit, s.key, r))} />
                    <label className="check">
                      <input type="checkbox" checked={s.done} onChange={() => setEdit(toggleEditDone(edit, s.key))} aria-label={`${name}: done`} />
                      Done
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={s.warmup} onChange={() => setEdit(toggleEditWarmup(edit, s.key))} aria-label={`${name}: warm-up`} />
                      Warm‑up
                    </label>
                    <button type="button" className="icon-btn" aria-label={`Remove ${name}`} disabled={!canRemove(edit, s.key)} onClick={() => setEdit(removeEditSet(edit, s.key))}>
                      <Icon name="trash" size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </Card>
  );
}

/** Times, effort and notes, in a side panel. A PUT with only the fields that changed. */
function DetailsPanel({ open, onClose, row }: { open: boolean; onClose: () => void; row: SessionRow }) {
  return (
    <Panel open={open} onClose={onClose} title="Session details">
      {open ? <DetailsForm row={row} onDone={onClose} /> : null}
    </Panel>
  );
}

function DetailsForm({ row, onDone }: { row: SessionRow; onDone: () => void }) {
  const { update } = useWrites();
  const { toast, fail } = useToast();
  const [start, setStart] = useState(toLocalInput(row.startedAt));
  const [end, setEnd] = useState(row.endedAt ? toLocalInput(row.endedAt) : '');
  const [effort, setEffort] = useState<number | null>(row.effort ?? null);
  const [notes, setNotes] = useState(row.notes ?? '');
  const [busy, setBusy] = useState(false);

  const s = fromLocalInput(start);
  const e = end ? fromLocalInput(end) : null;
  const startErr = !s ? 'Enter a start time.' : Date.parse(s) > Date.now() + 60_000 ? 'The start can’t be in the future.' : null;
  const endErr = row.endedAt && !e ? 'Enter an end time.' : s && e && Date.parse(e) <= Date.parse(s) ? 'The end comes after the start.' : s && e && Date.parse(e) - Date.parse(s) > 12 * 3_600_000 ? 'A session is at most 12 hours.' : null;
  const notesErr = notes.trim().length > 500 ? 'At most 500 characters.' : null;

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (startErr || endErr || notesErr || !s) return;
    const patch: Record<string, unknown> = {};
    if (s !== row.startedAt && toLocalInput(s) !== toLocalInput(row.startedAt)) patch.startedAt = s;
    if (e && (!row.endedAt || toLocalInput(e) !== toLocalInput(row.endedAt))) patch.endedAt = e;
    if (effort !== (row.effort ?? null)) patch.effort = effort;
    const n = notes.trim() || null;
    if (n !== (row.notes ?? null)) patch.notes = n;
    if (Object.keys(patch).length === 0) {
      onDone();
      return;
    }
    const before: Record<string, unknown> = {};
    for (const k of Object.keys(patch)) before[k] = (row as Record<string, unknown>)[k] ?? null;
    setBusy(true);
    try {
      await update('workout-sessions', row.documentId, patch);
      toast('Session saved', { label: 'Undo', run: () => void update('workout-sessions', row.documentId, before).catch(fail) });
      onDone();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="stack" noValidate>
      <div className="row2">
        <Field label="Started" error={startErr}>
          {(p) => <Input {...p} type="datetime-local" value={start} onChange={(x) => setStart(x.target.value)} />}
        </Field>
        <Field label="Ended" error={endErr}>
          {(p) => <Input {...p} type="datetime-local" value={end} onChange={(x) => setEnd(x.target.value)} />}
        </Field>
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="t-label" style={{ marginBottom: 6 }}>
          How hard was it overall?
        </legend>
        <div className="chips">
          {EFFORT_CHIPS.map((c) => (
            <button key={c.value} type="button" className="chip-btn" aria-pressed={effort === c.value} onClick={() => setEffort(effort === c.value ? null : c.value)}>
              {c.label} <span className="num muted">{c.value}</span>
            </button>
          ))}
          <button type="button" className="chip-btn" aria-pressed={effort == null} onClick={() => setEffort(null)}>
            Not rated
          </button>
        </div>
        {effort != null && !EFFORT_CHIPS.some((c) => c.value === effort) ? <p className="field-hint">Rated {effort} of 10.</p> : <p className="field-hint">Optional. Your own rating of the whole session.</p>}
      </fieldset>
      <Field label="Notes (optional)" error={notesErr} hint={`${notes.trim().length} of 500`}>
        {(p) => <TextArea {...p} rows={4} value={notes} maxLength={600} onChange={(x) => setNotes(x.target.value)} />}
      </Field>
      <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
        <Button tone="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button tone="primary" type="submit" busy={busy}>
          Save details
        </Button>
      </div>
    </form>
  );
}
