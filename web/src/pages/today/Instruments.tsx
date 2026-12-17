/**
 * The quiet instruments beside the hero: water (one-tap adds with Undo), steps, weight (with an
 * inline weigh-in) and the gym. Weight is described, never judged: no colours for up or down.
 */
import { useId, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { lbToKg } from '@nokaru/shared/units';
import { highestPlanSequenceNo, weekOf, PLAN_WEEKS } from '@nokaru/shared/gym/rules';
import type { TrendPoint } from '@nokaru/shared/trend';
import { useWrites } from '../../data/store';
import { addDays, formatTime, relativeDay } from '../../data/dates';
import { liftInfo, liftName } from '../../data/gym';
import { Icon } from '../../ui/Icon';
import { Button, Input, useToast } from '../../ui/kit';
import { Card } from '../../ui/parts';
import {
  containers,
  fmtWeight1,
  group,
  MAX_WATER_ENTRIES_PER_DAY,
  roundMl,
  spokenUnit,
  toMl,
  waterAmount,
  waterCopy,
  waterNumber,
  weightIn,
  weightUnit,
  type Units,
  type WaterUnit,
} from './logic';
import type { Session, TodayData } from './useToday';

/** "today", "yesterday" or "Mon 14 Dec", inside a sentence. */
const dayWord = (date: string, today: string) => {
  const r = relativeDay(date, today);
  return r === 'Today' || r === 'Yesterday' ? r.toLowerCase() : r;
};

/* ---------- water ---------- */

export function Water({ d }: { d: TodayData }) {
  const { create, remove } = useWrites();
  const { toast, fail } = useToast();
  const [other, setOther] = useState(false);
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const unit: WaterUnit = d.waterUnit;
  const pct = d.waterGoal > 0 ? Math.min(100, (d.waterMl / d.waterGoal) * 100) : 0;
  const errId = useId();

  const add = (ml: number) => {
    if (d.todayWater.length >= MAX_WATER_ENTRIES_PER_DAY) {
      toast(waterCopy.full);
      return;
    }
    const tz = d.profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    create('water-entries', { loggedAt: new Date().toISOString(), localDate: d.today, amountMl: roundMl(ml), source: 'manual', timeZone: tz })
      .then((row) =>
        toast(waterCopy.logged(waterAmount(ml, unit)), {
          label: 'Undo',
          run: () =>
            void remove('water-entries', row.documentId)
              .then(() => toast(waterCopy.removed(waterAmount(ml, unit))))
              .catch(fail),
        }),
      )
      .catch(fail);
  };

  const submitOther = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount.replace(',', '.'));
    const ml = toMl(n, unit);
    if (!Number.isFinite(n) || ml <= 0 || ml > 5000) {
      setErr(unit === 'ml' ? 'Enter an amount from 1 to 5,000 ml.' : 'Enter an amount from 1 to 169 oz.');
      return;
    }
    setErr(null);
    setAmount('');
    setOther(false);
    add(ml);
  };

  return (
    <Card title="Water" id="td-water" className="td-water" action={<span className="t-caption muted">{d.todayWater.length ? `Last at ${formatTime(d.todayWater[d.todayWater.length - 1].loggedAt)}` : ''}</span>}>
      <p className="td-read">
        <span className="td-read-num num">{waterNumber(d.waterMl, unit)}</span>
        <span className="td-read-of muted">
          / {waterNumber(d.waterGoal, unit)} {unit}
        </span>
      </p>
      <div className="meter water" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="sr-only">
        Water today: {waterAmount(d.waterMl, unit)} of {waterAmount(d.waterGoal, unit)}
      </p>
      <div className="td-quick" role="group" aria-label="Add water">
        {containers(unit).map((c) => (
          <button key={c.id} type="button" className="btn td-chip-btn" onClick={() => add(c.ml)}>
            + {c.name} <span className="muted num">{waterAmount(c.ml, unit)}</span>
          </button>
        ))}
        <button type="button" className="btn btn-ghost td-chip-btn" aria-expanded={other} onClick={() => setOther((v) => !v)}>
          Other…
        </button>
      </div>
      {other ? (
        <form className="td-inline" onSubmit={submitOther}>
          <label className="td-inline-label">
            <span className="t-label">Amount ({unit})</span>
            <Input
              inputMode="decimal"
              value={amount}
              autoFocus
              aria-invalid={err ? true : undefined}
              aria-describedby={err ? errId : undefined}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setOther(false)}
            />
          </label>
          <Button tone="primary" type="submit">
            Add
          </Button>
          {err ? (
            <p className="field-error td-inline-err" id={errId}>
              {err}
            </p>
          ) : null}
        </form>
      ) : null}
    </Card>
  );
}

/* ---------- steps ---------- */

export function Steps({ d }: { d: TodayData }) {
  const s = d.stepsToday;
  const target = d.stepsTarget;
  const source = s?.source === 'health_connect' ? 'From Health Connect' : s ? 'Entered by hand' : null;
  return (
    <Card title="Steps" id="td-steps" className="td-steps">
      <p className="td-read">
        <span className="td-read-num num">{s ? group(s.steps) : '—'}</span>
        {target != null ? <span className="td-read-of muted">/ {group(target)}</span> : null}
      </p>
      {target != null ? (
        <div className="meter steps" aria-hidden="true">
          <span style={{ width: `${s ? Math.min(100, (s.steps / Math.max(1, target)) * 100) : 0}%` }} />
        </div>
      ) : null}
      <p className="sr-only">{s ? `${group(s.steps)} steps today${target != null ? ` of ${group(target)}` : ''}` : 'No steps yet today'}</p>
      <p className="t-caption muted td-under">
        {s ? source : 'No steps yet today. They come from your phone.'}
        {d.stepsAvg != null ? ` · Past 7 days: ${group(d.stepsAvg)} a day` : ''}
      </p>
    </Card>
  );
}

/* ---------- weight ---------- */

function Spark({ trend, points, from, to }: { trend: TrendPoint[]; points: { localDate: string; weightKg: number }[]; from: string; to: string }) {
  const W = 240;
  const H = 56;
  const t = trend.filter((p) => p.localDate >= from);
  const ps = points.filter((p) => p.localDate >= from);
  if (t.length < 2) return null;
  const vals = [...t.map((p) => p.trendKg), ...ps.map((p) => p.weightKg)];
  const lo = Math.min(...vals) - 0.3;
  const hi = Math.max(...vals) + 0.3;
  const t0 = Date.parse(from);
  const span = Math.max(1, Date.parse(to) - t0);
  const x = (d: string) => 4 + ((Date.parse(d) - t0) / span) * (W - 8);
  const y = (v: number) => 4 + (1 - (v - lo) / (hi - lo)) * (H - 8);
  const path = t.map((p, i) => `${i ? 'L' : 'M'}${x(p.localDate).toFixed(1)},${y(p.trendKg).toFixed(1)}`).join('');
  const last = t[t.length - 1];
  return (
    <svg className="td-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {ps.map((p) => (
        <circle key={p.localDate} cx={x(p.localDate)} cy={y(p.weightKg)} r={2} fill="var(--muted)" opacity={0.5} />
      ))}
      <path d={path} fill="none" stroke="var(--text)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(last.localDate)} cy={y(last.trendKg)} r={3.5} fill="var(--text)" />
    </svg>
  );
}

export function Weight({ d }: { d: TodayData }) {
  const { create, remove } = useWrites();
  const { toast, fail } = useToast();
  const [value, setValue] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const errId = useId();
  const units: Units = d.units;
  const u = weightUnit(units);
  const latest = d.daily[d.daily.length - 1] ?? null;
  const trendNow = d.trend[d.trend.length - 1] ?? null;
  const past = [...d.trend].reverse().find((p) => p.localDate <= addDays(d.today, -28)) ?? null;
  const change = trendNow && past ? weightIn(trendNow.trendKg, units) - weightIn(past.trendKg, units) : null;
  const changeText =
    change == null ? null : Math.abs(change) < 0.05 ? 'About the same as 4 weeks ago' : `${change < 0 ? 'Down' : 'Up'} ${Math.abs(change).toFixed(1)} ${u} in 4 weeks`;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(value.replace(',', '.'));
    const kg = units === 'imperial' ? lbToKg(n) : Math.round(n * 1000) / 1000;
    if (!Number.isFinite(n) || kg <= 20 || kg >= 400) {
      setErr(units === 'imperial' ? 'Enter a weight like 165.4.' : 'Enter a weight like 72.4.');
      return;
    }
    setErr(null);
    setValue('');
    create('weight-entries', { measuredAt: new Date().toISOString(), localDate: d.today, weightKg: kg, source: 'manual', externalId: null })
      .then((row) =>
        toast('Weigh-in saved for today', {
          label: 'Undo',
          run: () => void remove('weight-entries', row.documentId).catch(fail),
        }),
      )
      .catch(fail);
  };

  return (
    <Card title="Weight" id="td-weight" className="td-weight" action={<Link to="/progress">Progress</Link>}>
      <div className="td-weight-top">
        <div>
          <p className="td-read">
            <span className="td-read-num num">{trendNow ? fmtWeight1(trendNow.trendKg, units) : '—'}</span>
            <span className="td-read-of muted">{u} trend</span>
          </p>
          <p className="t-caption muted td-under">
            {latest
              ? `Last weigh-in: ${fmtWeight1(latest.weightKg, units)} ${u}, ${dayWord(latest.localDate, d.today)}`
              : 'No weigh-ins yet.'}
          </p>
          {changeText ? <p className="t-caption td-under">{changeText}</p> : null}
        </div>
      </div>
      <Spark trend={d.trend} points={d.daily} from={addDays(d.today, -42)} to={d.today} />
      <p className="sr-only">
        {trendNow ? `Trend weight ${fmtWeight1(trendNow.trendKg, units)} ${spokenUnit(units)}.` : ''} {changeText ?? ''}
      </p>
      <form className="td-inline" onSubmit={submit}>
        <label className="td-inline-label">
          <span className="t-label">Today’s weight ({u})</span>
          <Input
            inputMode="decimal"
            value={value}
            placeholder={units === 'imperial' ? '165.4' : '72.4'}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? errId : undefined}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <Button type="submit">Log weight</Button>
        {err ? (
          <p className="field-error td-inline-err" id={errId}>
            {err}
          </p>
        ) : null}
      </form>
    </Card>
  );
}

/* ---------- gym ---------- */

function minutes(s: Session): number | null {
  return s.endedAt ? Math.max(1, Math.round((Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60_000)) : null;
}
const workingSets = (s: Session) => s.sets.filter((x) => x.done && !x.warmup).length;
const weekText = (seq: number) => {
  const w = weekOf(seq);
  return w.beyondPlan ? `${PLAN_WEEKS}+` : String(w.planWeek);
};
function title(s: { sequenceNo: number; routineName?: string | null; routineId?: string | null; repeatOf?: string | null }): string {
  if (s.routineId) return s.routineName?.trim() || `Full body · Week ${weekText(s.sequenceNo)}`;
  if (s.repeatOf) return 'Repeat';
  return `Full body · Week ${weekText(s.sequenceNo)}`;
}

/** Each lift of a session with its top working weight, in the order they were done. */
function liftsOf(s: Session): { id: string; name: string; weight: number | null; unit: string }[] {
  const out = new Map<string, { id: string; name: string; weight: number | null; unit: string }>();
  for (const x of s.sets) {
    const id = x.swapId ?? x.exerciseId;
    const held = out.get(id) ?? { id, name: liftName(id), weight: null, unit: x.unit };
    const loaded = liftInfo(id)?.load === 'external' && x.weight > 0;
    if (!x.warmup && x.done && loaded && (held.weight == null || x.weight > held.weight)) {
      held.weight = x.weight;
      held.unit = x.unit;
    }
    out.set(id, held);
  }
  return [...out.values()];
}

export function Gym({ d }: { d: TodayData }) {
  const todays = d.sessions.filter((s) => s.localDate === d.today);
  const open = todays.find((s) => !s.endedAt) ?? null;
  const done = todays.filter((s) => s.endedAt);
  const lastPlan = [...d.sessions].reverse().find((s) => !s.repeatOf && !s.routineId && s.endedAt) ?? null;
  const lastAny = [...d.sessions].reverse().find((s) => s.endedAt && s.localDate < d.today) ?? null;
  const nextSeq = highestPlanSequenceNo(d.sessions) + 1;
  const lifts = lastPlan ? liftsOf(lastPlan) : [];

  let body;
  if (open) {
    body = (
      <>
        <p className="td-gym-title">{title(open)}</p>
        <p className="t-label muted">In progress since {formatTime(open.startedAt)} · {workingSets(open)} sets so far</p>
      </>
    );
  } else if (done.length) {
    const s = done[done.length - 1];
    body = (
      <>
        <p className="td-gym-done">
          <Icon name="check" size={18} /> Done today
        </p>
        <p className="td-gym-title">{title(s)}</p>
        <p className="t-label muted">
          Today’s gym session · {minutes(s)} min · {workingSets(s)} sets
        </p>
        <ul className="td-lifts">
          {liftsOf(s).map((l) => (
            <li key={l.id}>
              <span>{l.name}</span>
              <span className="num muted">{l.weight != null ? `${l.weight} ${l.unit}` : ''}</span>
            </li>
          ))}
        </ul>
      </>
    );
  } else {
    body = (
      <>
        <p className="td-kicker">Next session</p>
        <p className="td-gym-title">{title({ sequenceNo: nextSeq })}</p>
        <p className="t-label muted">{lifts.length ? `${lifts.length} lifts` : 'Six lifts'}{lastAny ? ` · Last workout: ${relativeDay(lastAny.localDate, d.today)}` : ''}</p>
        {lifts.length ? (
          <ul className="td-lifts" aria-label="Last time">
            {lifts.map((l) => (
              <li key={l.id}>
                <span>{l.name}</span>
                <span className="num muted">{l.weight != null ? `${l.weight} ${l.unit}` : ''}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </>
    );
  }

  return (
    <Card title="Gym" id="td-gym" className="td-gym">
      {body}
      <Link to="/move" className="btn td-gym-go">
        {open ? 'Open the session' : done.length ? 'See it in Move' : 'Go to Move'}
        <Icon name="chevronRight" size={18} />
      </Link>
    </Card>
  );
}
