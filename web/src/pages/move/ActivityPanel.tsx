/**
 * "Log a workout": an activity session typed in by hand (activity.md §1, `source: 'nokaru'`): its
 * type, day, start time and length, optionally a distance, how it felt, effort and notes. The
 * server's cross-field rules (activityIssues) are checked before it's sent.
 */
import { useState } from 'react';
import { activityIssues, ActivitySessionInput, ACTIVITY_TYPES } from '@nokaru/shared/schemas';
import { useWrites } from '../../data/store';
import { Button, Field, Input, Panel, Select, TextArea, useToast } from '../../ui/kit';
import { ACTIVITY_LABEL } from './copy';
import { isoWithOffset } from './draft';

export function ActivityPanel({ open, onClose, today, effortOn }: { open: boolean; onClose: () => void; today: string; effortOn: boolean }) {
  const { create } = useWrites();
  const { toast, fail } = useToast();
  const [type, setType] = useState<(typeof ACTIVITY_TYPES)[number]>('walk');
  const [date, setDate] = useState(today);
  const [time, setTime] = useState(() => {
    const d = new Date(Date.now() - 45 * 60_000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const [minutes, setMinutes] = useState('30');
  const [km, setKm] = useState('');
  const [feel, setFeel] = useState<'' | 'easy' | 'ok' | 'hard'>('');
  const [effort, setEffort] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    const mins = Number(minutes);
    if (!(mins > 0 && mins <= 24 * 60)) return setError('Minutes: from 1 to 1,440.');
    const start = new Date(`${date}T${time}:00`).getTime();
    if (!Number.isFinite(start)) return setError('Pick a day and a start time.');
    const dist = km.trim() === '' ? null : Math.round(Number(km.replace(',', '.')) * 1000 * 10) / 10;
    if (dist !== null && !(dist > 0)) return setError('Distance: a number of kilometres, or leave it blank.');
    const body = {
      localDate: date,
      type,
      startedAt: isoWithOffset(start),
      endedAt: isoWithOffset(start + mins * 60_000),
      movingSeconds: Math.round(mins * 60),
      pauses: [],
      distanceM: dist,
      distanceSource: dist === null ? null : 'typed',
      feel: feel || null,
      ...(effortOn && effort !== '' ? { effort: Number(effort) } : {}),
      notes: notes.trim() || null,
      source: 'nokaru' as const,
      hcRecordId: null,
      hcOrigin: null,
      enrichment: null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    const parsed = ActivitySessionInput.omit({ clientId: true }).safeParse(body);
    const cross = activityIssues(body);
    if (!parsed.success || cross.length) {
      const issues = [...(parsed.success ? [] : parsed.error.issues), ...cross];
      return setError(issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    }
    setBusy(true);
    try {
      await create('activity-sessions', body);
      toast(`${ACTIVITY_LABEL[type]} logged`);
      setNotes('');
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      open={open}
      onClose={onClose}
      title="Log a workout"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" busy={busy} onClick={() => void save()}>
            Log workout
          </Button>
        </>
      }
    >
      <form
        className="mv-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="What">
          {(p) => (
            <Select {...p} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ACTIVITY_LABEL[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="mv-form-row">
          <Field label="Day">{(p) => <Input {...p} type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label="Started at">{(p) => <Input {...p} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
        </div>
        <div className="mv-form-row">
          <Field label="Minutes">{(p) => <Input {...p} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/[^0-9]/g, ''))} />}</Field>
          <Field label="Distance, km" hint="Optional">
            {(p) => <Input {...p} inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} />}
          </Field>
        </div>
        <Field label="How did it feel?">
          {(p) => (
            <Select {...p} value={feel} onChange={(e) => setFeel(e.target.value as typeof feel)}>
              <option value="">Not saying</option>
              <option value="easy">Easy</option>
              <option value="ok">OK</option>
              <option value="hard">Hard</option>
            </Select>
          )}
        </Field>
        {effortOn ? (
          <Field label="How hard was it overall? (0–10)" hint="Optional. 3 easy, 5 OK, 7 hard, 9 very hard.">
            {(p) => (
              <Select {...p} value={effort} onChange={(e) => setEffort(e.target.value)}>
                <option value="">Not rated</option>
                {Array.from({ length: 11 }, (_, n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Notes" hint="Optional, up to 500 characters.">
          {(p) => <TextArea {...p} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Panel>
  );
}
