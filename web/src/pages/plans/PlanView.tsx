/**
 * `/plans/$id`: the whole plan. The week strip, then every week (a grid of lifts × weeks on a wide
 * screen, collapsible weeks on a phone, so the ramp and the lighter weeks show), then every day's
 * lifts in full.
 */
import { Link, useNavigate } from '@tanstack/react-router';
import { usePlans } from '../../data/plans/mockApi';
import { Button, ConfirmButton, Empty, Loading } from '../../ui/kit';
import { PageHead, Stat } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { errorText } from '../../data/api';
import { DayDetail, WeekGrid, WeekList, WeekStrip } from './PlanParts';
import { liftsPerDay, plural, rampText, templateById, WEEKDAYS_SHORT, weekTotals } from './planHelpers';
import { usePlanActions } from './usePlanActions';
import { ActiveNote } from './ActiveNote';
import './plans.css';

export function PlanView({ id }: { id: string }) {
  const plans = usePlans();
  const navigate = useNavigate();
  const { duplicate, del, setActive, busy } = usePlanActions();
  if (plans.isPending) return <Loading label="Loading the plan" />;
  if (plans.isError) return <Empty title="The plan didn’t load">{errorText(plans.error)}</Empty>;
  const plan = plans.data.find((p) => p.documentId === id);
  if (!plan)
    return (
      <Empty title="This plan isn’t here" action={<Link to="/plans">Back to plans</Link>}>
        It may have been deleted.
      </Empty>
    );
  const active = plans.data.find((p) => p.active);
  const totals = weekTotals(plan);
  const perWeek = totals.map((t) => t.required);
  const minW = Math.min(...perWeek);
  const maxW = Math.max(...perWeek);
  const ramp = rampText(plan);
  const tpl = plan.source === 'template' ? templateById(plan.templateId ?? undefined) : undefined;

  return (
    <>
      <nav aria-label="Breadcrumb" className="pl-crumb">
        <Link to="/plans">
          <Icon name="back" size={16} /> Plans
        </Link>
      </nav>
      <PageHead
        title={plan.name}
        sub={
          <span className="pl-head-sub">
            {plan.active ? <span className="chip accent">Active</span> : null}
            <span>Revision {plan.revision}</span>
            <span>{plan.source === 'template' ? `From the template ${tpl?.name ?? plan.templateId}` : plan.source === 'copy' ? 'A copy' : 'Made from scratch'}</span>
          </span>
        }
        actions={
          <>
            <Link to="/plans/$id/edit" params={{ id: plan.documentId }} className="btn btn-primary">
              <Icon name="edit" size={18} />
              Edit plan
            </Link>
            {plan.active ? (
              <Button disabled={busy} onClick={() => setActive(plan, false, undefined)}>
                Stop using
              </Button>
            ) : (
              <Button icon="check" disabled={busy} onClick={() => setActive(plan, true, active)}>
                Make active
              </Button>
            )}
            <Button tone="ghost" icon="copy" disabled={busy} onClick={() => duplicate(plan, true)}>
              Duplicate
            </Button>
            <ConfirmButton confirmLabel="Delete plan?" busy={busy} onConfirm={() => del(plan, () => void navigate({ to: '/plans' }))}>
              Delete
            </ConfirmButton>
          </>
        }
      />

      <div className="pl-view-top">
        <section className="card pl-hero" aria-labelledby="pl-shape-h">
          <h2 id="pl-shape-h" className="sr-only">
            The plan at a glance
          </h2>
          <div className="stat-row">
            <Stat value={plan.weeks} unit={plan.weeks === 1 ? 'week' : 'weeks'} label="Length" />
            <Stat value={plan.days.length} unit={plan.days.length === 1 ? 'day' : 'days'} label="Each week" />
            <Stat value={liftsPerDay(plan).replace(/ lifts?$/, '')} unit="lifts" label="Each day" />
            <Stat value={minW === maxW ? minW : `${minW}–${maxW}`} unit="sets" label="Each week" />
          </div>
          <WeekStrip plan={plan} />
          <ul className="pl-shape-lines">
            <li>
              <strong>Days:</strong> {plan.days.map((d, i) => `${d.name}${plan.weekdays ? ` (${WEEKDAYS_SHORT[plan.weekdays[i]]})` : ''}`).join(', then ')}.
              {plan.weekdays ? ' Weekdays are suggestions.' : ' On whichever days suit you.'}
            </li>
            <li>
              <strong>Set ramp:</strong> {ramp ? `${ramp}.` : 'The same sets every week.'}
            </li>
            <li>
              <strong>Lighter weeks:</strong>{' '}
              {plan.lighterWeeks.length ? `${[...plan.lighterWeeks].sort((a, b) => a - b).map((w) => `week ${w}`).join(', ')}: one set fewer per lift, no optional sets.` : 'None.'}
            </li>
          </ul>
        </section>
        <ActiveNote active={active ?? null} />
      </div>

      <section className="pl-section" aria-labelledby="pl-weeks-h">
        <div className="pl-section-head">
          <h2 id="pl-weeks-h" className="pl-h2">
            Week by week
          </h2>
          <span className="muted t-label">
            {plural(plan.weeks, 'week')}. “+1” is an optional set; <span className="pl-key-changed">shaded</span> numbers differ from the day as written.
          </span>
        </div>
        <div className="pl-wide-only">
          <WeekGrid plan={plan} />
        </div>
        <div className="pl-narrow-only">
          <WeekList plan={plan} />
        </div>
      </section>

      <section className="pl-section" aria-labelledby="pl-days-h">
        <div className="pl-section-head">
          <h2 id="pl-days-h" className="pl-h2">
            Every day, in full
          </h2>
          <span className="muted t-label">Sets as written; the week-by-week view shows each week’s count.</span>
        </div>
        <div className="pl-days">
          {plan.days.map((d, i) => (
            <div key={d.key} className="card">
              <DayDetail day={d} weekday={plan.weekdays?.[i] ?? null} />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
