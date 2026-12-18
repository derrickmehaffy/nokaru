import { useState } from 'react';
import { createRoute, Link } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { usePlans } from '../../data/plans/mockApi';
import { Empty, Loading } from '../../ui/kit';
import { errorText } from '../../data/api';
import { PlansPage } from './PlansPage';
import { PlanView } from './PlanView';
import { PlanEditor } from './PlanEditor';
import { blankPlan, fromTemplate, inputOf, templateById } from './planHelpers';

const plansRoute = createRoute({ getParentRoute: () => rootRoute, path: '/plans', component: PlansPage });

const newRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plans/new',
  validateSearch: (s: Record<string, unknown>): { template?: string } => (typeof s.template === 'string' && s.template ? { template: s.template } : {}),
  component: NewPlan,
});

const viewRoute = createRoute({ getParentRoute: () => rootRoute, path: '/plans/$id', component: ViewPlan });
const editRoute = createRoute({ getParentRoute: () => rootRoute, path: '/plans/$id/edit', component: EditPlan });

function NewPlan() {
  const { template } = newRoute.useSearch();
  const t = templateById(template);
  // Keyed by the template, so picking another one starts a fresh editor.
  return <NewPlanEditor key={t?.id ?? 'scratch'} templateId={t?.id} />;
}

function NewPlanEditor({ templateId }: { templateId: string | undefined }) {
  const t = templateById(templateId);
  const [initial] = useState(() => (t ? fromTemplate(t) : blankPlan()));
  return (
    <PlanEditor
      initial={initial}
      documentId={null}
      title="New plan"
      intro={
        t ? (
          <>
            From the template <strong>{t.name}</strong>. It’s your own copy: change anything. <Link to="/plans/new">Start from scratch instead</Link>
          </>
        ) : (
          <>
            From scratch. Or <Link to="/plans">start from a template</Link>.
          </>
        )
      }
    />
  );
}

function ViewPlan() {
  const { id } = viewRoute.useParams();
  return <PlanView id={id} />;
}

function EditPlan() {
  const { id } = editRoute.useParams();
  const plans = usePlans();
  if (plans.isPending) return <Loading label="Loading the plan" />;
  if (plans.isError) return <Empty title="The plan didn’t load">{errorText(plans.error)}</Empty>;
  const plan = plans.data.find((p) => p.documentId === id);
  if (!plan)
    return (
      <Empty title="This plan isn’t here" action={<Link to="/plans">Back to plans</Link>}>
        It may have been deleted.
      </Empty>
    );
  return <PlanEditor key={`${plan.documentId}-${plan.revision}`} initial={inputOf(plan)} documentId={plan.documentId} title={`Edit ${plan.name}`} intro={<>Revision {plan.revision}. Saving makes revision {plan.revision + 1}.</>} />;
}

/** Plans: the routes this area owns. */
export const routes = [plansRoute, newRoute, viewRoute, editRoute];
