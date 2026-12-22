/**
 * The plan editor's way in (training-plans.md §7a, #1002): New plan (from nothing or a library plan)
 * and Edit on a plan, through to one write, from Your plan. Plan names here are made up.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { PLAN_TEMPLATES } from '@nokaru/shared';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import PlanRoute from '@/app/settings/plan';
import DayRoute from '@/app/settings/plan-edit-day';
import EditRoute from '@/app/settings/plan-edit';
import NewRoute from '@/app/settings/plan-new';
import PlansRoute from '@/app/settings/plans';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

import { usePlanEditor } from '../planEditorStore';
import { trainingPlans } from '../trainingPlansSchema';

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const AT = '2026-12-22T15:00:00.000Z';
const T = PLAN_TEMPLATES[0]!;
let db: Db;
const metrics = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function Root() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <DbProvider db={db}>
          <SheetRoot>
            <Stack screenOptions={{ headerShown: false }} />
          </SheetRoot>
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const routes = {
  _layout: Root,
  'settings/plans': PlansRoute,
  'settings/plan': PlanRoute,
  'settings/plan-new': NewRoute,
  'settings/plan-edit': EditRoute,
  'settings/plan-edit-day': DayRoute,
};
const ops = () => db.select().from(outbox).all().map((o) => [o.entity, o.clientId, o.op, o.payload] as const);
function insertPlan(over: Partial<typeof trainingPlans.$inferInsert> = {}) {
  db.insert(trainingPlans)
    .values({ clientId: 'p1', documentId: 'd1', updatedAt: AT, deletedAt: null, name: 'Example plan', source: 'scratch', templateId: null, weeks: T.plan.weeks, days: T.plan.days, weekdays: null, lighterWeeks: [], weekSets: [], lighterLoadPct: null, active: false, revision: 2, ...over })
    .run();
}

beforeEach(() => {
  mockDims.value = { width: 360, height: 840, scale: 2, fontScale: 1 };
  setClock(() => Date.parse(AT));
  resetAppConfig();
  useAppConfig.setState({ trainingPlans: true });
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  usePlanEditor.getState().close();
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('New plan › a library plan: the editor opens on its copy, and Save makes it the user’s own', async () => {
  await renderRouter(routes, { initialUrl: '/settings/plans' });
  await fireEvent.press(await screen.findByTestId('plans-new'));
  await fireEvent.press(await screen.findByTestId(`plan-new-${T.id}`));
  expect((await screen.findByTestId('plan-edit-name')).props.value).toBe(T.plan.name);
  await fireEvent.press(screen.getByTestId('plan-edit-save'));
  const o = ops();
  expect(o).toHaveLength(1);
  expect(o[0]![3]).toMatchObject({ source: 'copy', templateId: null, name: T.plan.name });
});

it('New plan › from nothing: a blank plan with one day, which needs a name and a lift', async () => {
  await renderRouter(routes, { initialUrl: '/settings/plan-new' });
  await fireEvent.press(await screen.findByTestId('plan-new-blank'));
  expect(await screen.findByTestId('plan-edit-blocked')).toHaveTextContent('Give the plan a name to save it');
  expect(usePlanEditor.getState().draft!.days.map((d) => d.name)).toEqual(['Day 1']);
});

it('Edit on a plan opens the editor on it; Save sends one update', async () => {
  insertPlan();
  await renderRouter(routes, { initialUrl: '/settings/plan?id=p1' });
  await fireEvent.press(await screen.findByTestId('plan-edit-open'));
  await fireEvent.changeText(await screen.findByTestId('plan-edit-name'), 'Renamed plan');
  await fireEvent.press(screen.getByTestId('plan-edit-save'));
  expect(ops()).toEqual([['training_plans', 'p1', 'update', { name: 'Renamed plan' }]]);
});

it('a plan holding something this build can’t keep whole says why instead of Edit', async () => {
  const days = structuredClone(T.plan.days) as unknown as Record<string, unknown>[];
  days[0] = { ...days[0], aNewerField: 1 };
  insertPlan({ days });
  await renderRouter(routes, { initialUrl: '/settings/plan?id=p1' });
  expect(await screen.findByTestId('plan-edit-why')).toHaveTextContent('Update Nokaru to edit this plan.');
  expect(screen.queryByTestId('plan-edit-open')).toBeNull();
});

it('the plans list says plans can also be built on the web', async () => {
  await renderRouter(routes, { initialUrl: '/settings/plans' });
  expect(await screen.findByText('You can also build and edit plans on the web.')).toBeOnTheScreen();
});
