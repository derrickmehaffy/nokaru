import { useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ACTIVITY_TYPES, type ActivitySession } from '@nokaru/shared/schemas';
import { formatLong, formatMedium, formatTime } from '../../data/dates';
import { useAppConfig, useWrites } from '../../data/store';
import { Icon } from '../../ui/Icon';
import { Button, ConfirmButton, Empty, Field, Input, Panel, Select, TextArea, useToast } from '../../ui/kit';
import { Card, PageHead } from '../../ui/parts';
import { ACTIVITY_NAME, distanceText, EFFORT_CHIPS, type Units } from './model';
import { effortWord } from './SessionPage';
import { useDays } from './useDays';
import './history.css';

type ActivityRow = ActivitySession & { documentId: string; updatedAt: string };

const FEEL: Record<NonNullable<ActivitySession['feel']>, string> = { easy: 'Felt easy', ok: 'Felt OK', hard: 'Felt hard' };
const FEEL_EFFORT = { easy: 3, ok: 5, hard: 7 } as const;
const SOURCE: Record<string, string> = { gps: 'from GPS', health_connect: 'from Health Connect', typed: 'typed' };

const mins = (s: number) => Math.max(0, Math.round(s / 60));

export function ActivityPage() {
  const { id } = useParams({ from: '/history/activity/$id' });
  const { rows, units } = useDays();
  const row = rows.activities.find((a) => (a as ActivityRow).documentId === id || a.clientId === id) as ActivityRow | undefined;
  const [open, setOpen] = useState(false);
  const { remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  if (!row) {
    return (
      <>
        <Link to="/history" className="back-link">
          <Icon name="back" size={18} /> History
        </Link>
        <PageHead title="Workout" />
        <Empty title="This workout isn’t here" action={<Link to="/history">Back to history</Link>}>
          It may have been deleted.
        </Empty>
      </>
    );
  }

  const total = Math.max(0, Math.round((Date.parse(row.endedAt) - Date.parse(row.startedAt)) / 1000));
  const paused = Math.max(0, total - row.movingSeconds);
  const moving = Math.max(1, mins(row.movingSeconds));
  const pace = row.distanceM && row.movingSeconds > 0 ? paceText(row.movingSeconds, row.distanceM, units) : null;
  const e = row.enrichment;

  const del = async () => {
    setBusy(true);
    try {
      await remove('activity-sessions', row.documentId);
      toast('Workout deleted', { label: 'Undo', run: () => void restore('activity-sessions', row).catch(fail) });
      void navigate({ to: '/history/$date', params: { date: row.localDate } });
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  return (
    <>
      <Link to="/history/$date" params={{ date: row.localDate }} className="back-link">
        <Icon name="back" size={18} /> {formatMedium(row.localDate)}
      </Link>
      <PageHead
        title={ACTIVITY_NAME[row.type]}
        sub={[formatLong(row.localDate), row.source === 'health_connect' ? 'from Health Connect' : null].filter(Boolean).join(' · ')}
        actions={
          <>
            <Button icon="edit" tone="primary" onClick={() => setOpen(true)}>
              Edit workout
            </Button>
            <ConfirmButton confirmLabel="Delete this workout" onConfirm={del} busy={busy}>
              <Icon name="trash" size={18} /> Delete
            </ConfirmButton>
          </>
        }
      />
      <div className="split">
        <div className="stack">
          <Card>
            <div className="stat-row">
              <div className="stat">
                <span className="value" style={{ color: 'var(--accent)' }}>
                  {moving}
                  <small>min</small>
                </span>
                <span className="label">Moving time</span>
              </div>
              <div className="stat">
                <span className="value">{row.distanceM ? distanceText(row.distanceM, units) : '–'}</span>
                <span className="label">Distance{row.distanceM && row.distanceSource ? `, ${SOURCE[row.distanceSource]}` : ''}</span>
              </div>
              <div className="stat">
                <span className="value">{pace ?? '–'}</span>
                <span className="label">Pace</span>
              </div>
              <div className="stat">
                <span className="value">{row.effort != null ? row.effort : row.feel ? FEEL_EFFORT[row.feel] : '–'}</span>
                <span className="label">{row.effort != null ? `Effort · ${effortWord(row.effort)}` : row.feel ? 'Effort, from how it felt' : 'Effort, not rated'}</span>
              </div>
            </div>
          </Card>
          <Card title="Details">
            <dl className="facts">
              <div>
                <dt>Time</dt>
                <dd>
                  {formatTime(row.startedAt)} – {formatTime(row.endedAt)}
                  {paused >= 60 ? ` · paused ${mins(paused)} min` : ''}
                </dd>
              </div>
              <div>
                <dt>How it felt</dt>
                <dd>{row.feel ? FEEL[row.feel] : <span className="muted">Not said</span>}</dd>
              </div>
              {e && (e.avgHr != null || e.maxHr != null) ? (
                <div>
                  <dt>Heart rate</dt>
                  <dd>{[e.avgHr != null ? `avg ${e.avgHr} bpm` : null, e.maxHr != null ? `max ${e.maxHr}` : null].filter(Boolean).join(' · ')}</dd>
                </div>
              ) : null}
              {e && (e.activeKcal != null || e.totalKcal != null) ? (
                <div>
                  <dt>Calories burned</dt>
                  <dd>{e.activeKcal != null ? `${Math.round(e.activeKcal)} kcal, estimated` : `${Math.round(e.totalKcal ?? 0)} kcal total, includes resting`}</dd>
                </div>
              ) : null}
              {row.hcOrigin ? (
                <div>
                  <dt>Recorded by</dt>
                  <dd className="t-label">{row.hcOrigin}</dd>
                </div>
              ) : null}
            </dl>
          </Card>
        </div>
        <aside className="stack sticky" aria-label="Notes">
          <Card title="Note">{row.notes ? <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{row.notes}</p> : <p className="muted" style={{ margin: 0 }}>No note.</p>}</Card>
        </aside>
      </div>
      <Panel open={open} onClose={() => setOpen(false)} title="Edit workout">
        {open ? <ActivityForm row={row} units={units} onDone={() => setOpen(false)} /> : null}
      </Panel>
    </>
  );
}

function paceText(movingSeconds: number, m: number, u: Units): string {
  const per = u === 'imperial' ? 1609.344 : 1000;
  const secs = movingSeconds / (m / per);
  if (!Number.isFinite(secs) || secs > 3600 * 3) return '–';
  const mm = Math.floor(secs / 60);
  const ss = Math.round(secs % 60);
  return `${mm}:${String(ss === 60 ? 59 : ss).padStart(2, '0')} /${u === 'imperial' ? 'mi' : 'km'}`;
}

function ActivityForm({ row, units, onDone }: { row: ActivityRow; units: Units; onDone: () => void }) {
  const { update } = useWrites();
  const { toast, fail } = useToast();
  const cfg = useAppConfig();
  const per = units === 'imperial' ? 1609.344 : 1000;
  const [type, setType] = useState(row.type);
  const [dist, setDist] = useState(row.distanceM ? String(Math.round((row.distanceM / per) * 100) / 100) : '');
  const [feel, setFeel] = useState(row.feel ?? null);
  const [effort, setEffort] = useState<number | null>(row.effort ?? null);
  const [notes, setNotes] = useState(row.notes ?? '');
  const [busy, setBusy] = useState(false);

  const d = dist.trim() === '' ? null : Number(dist.replace(',', '.'));
  const distM = d == null ? null : Math.round(d * per * 10) / 10;
  const distErr = d != null && (!Number.isFinite(d) || d <= 0 || (distM ?? 0) > 1_000_000) ? 'Enter a distance up to 1,000 km, or leave it empty.' : null;
  const notesErr = notes.trim().length > 500 ? 'At most 500 characters.' : null;

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (distErr || notesErr) return;
    const patch: Record<string, unknown> = {};
    if (type !== row.type) patch.type = type;
    const sameDist = (distM ?? null) === (row.distanceM ?? null) || (distM != null && row.distanceM != null && Math.abs(distM / per - row.distanceM / per) < 0.005);
    if (!sameDist) {
      patch.distanceM = distM;
      if (cfg.gpsDistance === true) patch.distanceSource = distM == null ? null : 'typed';
    }
    if (feel !== (row.feel ?? null)) patch.feel = feel;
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
      await update('activity-sessions', row.documentId, patch);
      toast('Workout saved', { label: 'Undo', run: () => void update('activity-sessions', row.documentId, before).catch(fail) });
      onDone();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="stack" noValidate>
      <Field label="Type">
        {(p) => (
          <Select {...p} value={type} onChange={(e) => setType(e.target.value as ActivitySession['type'])}>
            {ACTIVITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {ACTIVITY_NAME[t]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={units === 'imperial' ? 'Distance in miles (optional)' : 'Distance in km (optional)'} error={distErr}>
        {(p) => <Input {...p} inputMode="decimal" value={dist} onChange={(e) => setDist(e.target.value)} />}
      </Field>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="t-label" style={{ marginBottom: 6 }}>
          How did it feel?
        </legend>
        <div className="chips">
          {(['easy', 'ok', 'hard'] as const).map((f) => (
            <button key={f} type="button" className="chip-btn" aria-pressed={feel === f} onClick={() => setFeel(feel === f ? null : f)}>
              {f === 'easy' ? 'Easy' : f === 'ok' ? 'OK' : 'Hard'}
            </button>
          ))}
        </div>
      </fieldset>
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
        <p className="field-hint">Optional. You can change it later.</p>
      </fieldset>
      <Field label="Notes (optional)" error={notesErr} hint={`${notes.trim().length} of 500`}>
        {(p) => <TextArea {...p} rows={4} value={notes} maxLength={600} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
      <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
        <Button tone="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button tone="primary" type="submit" busy={busy}>
          Save workout
        </Button>
      </div>
    </form>
  );
}
