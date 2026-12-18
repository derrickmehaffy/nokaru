/**
 * `/plans`: the user's plans (the active one first and marked), the templates to start from, and
 * the ways in: a new plan from scratch or from a template, duplicate, delete with Undo, make active.
 */
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { MAX_PLANS, type TrainingPlan } from '../../data/plans/contract';
import { usePlans } from '../../data/plans/mockApi';
import { PLAN_TEMPLATES, type PlanTemplate } from '../../data/plans/templates';
import { Button, ButtonLink, ConfirmButton, Empty, Loading, Panel } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { errorText } from '../../data/api';
import { DayDetail, WeekStrip } from './PlanParts';
import { liftsPerDay, plural, rampText } from './planHelpers';
import { usePlanActions } from './usePlanActions';
import { ActiveNote } from './ActiveNote';
import './plans.css';

const updated = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function PlansPage() {
  const plans = usePlans();
  const [preview, setPreview] = useState<PlanTemplate | null>(null);
  const list = [...(plans.data ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || b.updatedAt.localeCompare(a.updatedAt));
  const active = list.find((p) => p.active);
  const full = list.length >= MAX_PLANS;

  return (
    <>
      <PageHead
        title="Plans"
        sub="Build the training plan you want: every week, every day, every lift."
        actions={full ? <span className="muted t-label">At most {MAX_PLANS} plans. Delete one to add another.</span> : <ButtonLink to="/plans/new" tone="primary" icon="plus">New plan</ButtonLink>}
      />

      <div className="pl-index">
        <section className="pl-mine" aria-labelledby="pl-mine-h">
          <h2 id="pl-mine-h" className="pl-h2">
            Your plans
          </h2>
          {plans.isPending ? (
            <Loading label="Loading plans" />
          ) : plans.isError ? (
            <Empty title="Plans didn’t load">{errorText(plans.error)}</Empty>
          ) : list.length === 0 ? (
            <Empty title="No plans yet" action={<ButtonLink to="/plans/new" icon="plus">Start from scratch</ButtonLink>}>
              Start from scratch or from one of the templates. Until you make a plan active, the phone runs the built-in plan.
            </Empty>
          ) : (
            <>
              <ActiveNote active={active ?? null} />
              <ul className="pl-cards">
                {list.map((p) => (
                  <PlanCard key={p.documentId} plan={p} active={active} />
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="pl-templates" aria-labelledby="pl-tpl-h">
          <h2 id="pl-tpl-h" className="pl-h2">
            Start from a template
          </h2>
          <p className="muted pl-lead">A template is a starting point: you get your own copy to change.</p>
          <ul className="pl-tpl-list">
            {PLAN_TEMPLATES.map((t, i) => (
              <li key={t.id} className="pl-tpl">
                <div className="pl-tpl-top">
                  <h3 className="t-title">{t.name}</h3>
                  {i === 0 ? <span className="chip accent">Built in</span> : null}
                </div>
                <p className="pl-tpl-sum">{t.summary}</p>
                <p className="muted t-label">{t.equipment}</p>
                <p className="pl-tpl-stats num">
                  {plural(t.plan.weeks, 'week')} × {plural(t.plan.days.length, 'day')} · {liftsPerDay(t.plan)}
                </p>
                <WeekStrip plan={t.plan} compact />
                <div className="toolbar">
                  <Link to="/plans/new" search={{ template: t.id }} className="btn btn-primary" aria-label={`Use template: ${t.name}`}>
                    Use template
                  </Link>
                  <Button tone="ghost" onClick={() => setPreview(t)} aria-label={`Preview ${t.name}`}>
                    Preview
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <Panel
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={preview?.name ?? 'Template'}
        wide
        footer={
          preview ? (
            <>
              <Button onClick={() => setPreview(null)}>Close</Button>
              <Link to="/plans/new" search={{ template: preview.id }} className="btn btn-primary">
                Use template
              </Link>
            </>
          ) : null
        }
      >
        {preview ? (
          <>
            <p>{preview.summary}</p>
            <p className="muted t-label">
              {preview.equipment} · {plural(preview.plan.weeks, 'week')} × {plural(preview.plan.days.length, 'day')}
            </p>
            {rampText(preview.plan) ? <p className="note">{rampText(preview.plan)}.</p> : null}
            <WeekStrip plan={preview.plan} />
            {preview.plan.days.map((d, i) => (
              <DayDetail key={d.key} day={d} weekday={preview.plan.weekdays?.[i] ?? null} />
            ))}
          </>
        ) : null}
      </Panel>
    </>
  );
}

function PlanCard({ plan: p, active }: { plan: TrainingPlan; active: TrainingPlan | undefined }) {
  const { duplicate, del, setActive, busy } = usePlanActions();
  return (
    <li className={`pl-card${p.active ? ' is-active' : ''}`}>
      <div className="pl-card-main">
        <div className="pl-card-top">
          <h3 className="t-title">
            <Link to="/plans/$id" params={{ id: p.documentId }} className="pl-card-link">
              {p.name}
            </Link>
          </h3>
          {p.active ? <span className="chip accent">Active</span> : null}
        </div>
        <p className="pl-card-meta">
          <span className="num">
            {plural(p.weeks, 'week')} × {plural(p.days.length, 'day')}
          </span>
          <span>{liftsPerDay(p)}</span>
          <span>Revision {p.revision}</span>
          <span>Updated {updated(p.updatedAt)}</span>
        </p>
        <p className="muted t-label pl-card-days">{p.days.map((d) => d.name).join(' · ')}</p>
        <WeekStrip plan={p} compact />
      </div>
      <div className="pl-card-actions">
        <Link to="/plans/$id/edit" params={{ id: p.documentId }} className="btn btn-quiet" aria-label={`Edit ${p.name}`}>
          <Icon name="edit" size={18} />
          Edit
        </Link>
        {p.active ? (
          <Button tone="ghost" disabled={busy} onClick={() => setActive(p, false, undefined)}>
            Stop using
          </Button>
        ) : (
          <Button tone="ghost" disabled={busy} icon="check" onClick={() => setActive(p, true, active)}>
            Make active
          </Button>
        )}
        <Button tone="ghost" icon="copy" disabled={busy} onClick={() => duplicate(p)} aria-label={`Duplicate ${p.name}`}>
          Duplicate
        </Button>
        <ConfirmButton confirmLabel="Delete plan?" busy={busy} onConfirm={() => del(p)}>
          Delete
        </ConfirmButton>
      </div>
    </li>
  );
}
