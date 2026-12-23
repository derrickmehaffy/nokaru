/**
 * The phone's plan library (training-plans.md §7, plan-tree.md): the bundled templates, flat until
 * they carry levels; a plan started from one, unedited, through the outbox; the input check refuses
 * anything else; `revision` stays local. Template names are the bundle's; nothing else is real.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { MAX_PLANS, PLAN_TEMPLATES } from '@nokaru/shared';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import LibraryRoute from '@/app/settings/plan-library';
import TemplateRoute from '@/app/settings/plan-template';
import PlansRoute from '@/app/settings/plans';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { validateInput } from '@/data/inputValidators';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { pushData } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { librarySections, libraryTemplates, startFromTemplate, templatePlanPayload, TooManyPlans } from '../planLibrary';
import { activePlanRow, planRowsAll, runnablePlan } from '../trainingPlans';
import { trainingPlans } from '../trainingPlansSchema';

const AT = '2026-12-17T15:00:00.000Z';
let db: Db;
const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function Root() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const routes = { _layout: Root, 'settings/plans': PlansRoute, 'settings/plan-library': LibraryRoute, 'settings/plan-template': TemplateRoute };

const T = PLAN_TEMPLATES[1]!;
const ops = () => db.select().from(outbox).all();

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetAppConfig();
  useAppConfig.setState({ trainingPlans: true });
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('the library', () => {
  it('lists every bundled template; one flat section until templates carry a level', () => {
    expect(libraryTemplates().map((t) => t.template.id)).toEqual(PLAN_TEMPLATES.map((t) => t.id));
    const flat = libraryTemplates().map((t) => ({ ...t, level: null }));
    expect(librarySections(flat)).toEqual([{ level: null, templates: flat }]);
  });

  it('groups by level once they do: beginner, intermediate, advanced, then any', () => {
    const [a, b, c] = libraryTemplates();
    const sections = librarySections([
      { ...a!, level: 'advanced' },
      { ...b!, level: 'beginner' },
      { ...c!, level: 'any' },
    ]);
    expect(sections.map((s) => s.level)).toEqual(['beginner', 'advanced', 'any']);
  });
});

describe('starting a plan from a template', () => {
  it('queues the template’s plan exactly as bundled, in use when asked; revision never goes out', () => {
    const clientId = startFromTemplate(db, T.id, true);
    const [op] = ops();
    expect(op).toMatchObject({ entity: 'training_plans', clientId, op: 'create' });
    expect(op!.payload).toEqual({ ...templatePlanPayload(T, true), clientId });
    expect(pushData('training_plans', op!.payload as Record<string, unknown>)).not.toHaveProperty('revision');
    expect(planRowsAll(db)).toHaveLength(1);
    expect(activePlanRow(db)?.clientId).toBe(clientId);
  });

  it('never adds the same template twice: a second start uses the one there', () => {
    const first = startFromTemplate(db, T.id, false);
    expect(startFromTemplate(db, T.id, false)).toBe(first);
    expect(ops()).toHaveLength(1);
  });

  it('stops at the plan cap', () => {
    for (let i = 0; i < MAX_PLANS; i++) {
      db.insert(trainingPlans)
        .values({ clientId: `p${i}`, documentId: `d${i}`, updatedAt: AT, deletedAt: null, name: `Example ${i}`, source: 'scratch', templateId: null, weeks: 4, days: T.plan.days, weekdays: null, lighterWeeks: [], weekSets: [], active: false, revision: 1 })
        .run();
    }
    expect(() => startFromTemplate(db, T.id, true)).toThrow(TooManyPlans);
  });

  it('the input check takes only a template’s plan, unedited', () => {
    const ok = { ...templatePlanPayload(T, false), clientId: '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f' };
    expect(validateInput('training_plans', ok, 'create') ?? []).toEqual([]);
    const refused = [
      { ...ok, source: 'scratch' },
      { ...ok, templateId: 'not-a-template' },
      { ...ok, name: 'My own name' },
      { ...ok, weeks: ok.weeks + 1 },
      { ...ok, days: ok.days.slice(1) },
      { ...ok, extra: 1 },
      // plan-week-values.md §2: the template's lighter-week load is part of "unedited"
      { ...ok, lighterLoadPct: ok.lighterLoadPct === 80 ? 85 : 80 },
    ];
    for (const r of refused) expect((validateInput('training_plans', r, 'create') ?? []).length).toBeGreaterThan(0);
  });

  it('a template\'s lighter-week load goes with it, to a server with planWeekReps only, and the plan runs with it (#1003)', () => {
    const withLoad = PLAN_TEMPLATES.find((t) => typeof t.plan.lighterLoadPct === 'number')!;
    const without = PLAN_TEMPLATES.find((t) => t.plan.lighterLoadPct === undefined);
    expect(templatePlanPayload(withLoad, false).lighterLoadPct).toBe(withLoad.plan.lighterLoadPct);
    if (without) expect(templatePlanPayload(without, false).lighterLoadPct).toBeNull();
    const payload = templatePlanPayload(withLoad, false) as unknown as Record<string, unknown>;
    expect(pushData('training_plans', payload)).not.toHaveProperty('lighterLoadPct');
    useAppConfig.setState({ planWeekReps: true });
    expect(pushData('training_plans', payload)).toHaveProperty('lighterLoadPct', withLoad.plan.lighterLoadPct);
    const clientId = startFromTemplate(db, withLoad.id, true);
    db.update(trainingPlans).set({ documentId: 'doc-1' }).run();
    const row = planRowsAll(db).find((r) => r.clientId === clientId)!;
    expect(row.lighterLoadPct).toBe(withLoad.plan.lighterLoadPct);
    expect(runnablePlan(row)?.lighterLoadPct).toBe(withLoad.plan.lighterLoadPct);
  });
});

describe('the screens', () => {
  it('Your plan opens the library; a template’s Use this plan adds it, in use, waiting to sync', async () => {
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    await fireEvent.press(await screen.findByTestId('plans-library'));
    await fireEvent.press(await screen.findByTestId(`library-${T.id}`));
    expect(await screen.findByText(T.summary)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('template-use'));
    expect(await screen.findByTestId('template-message')).toHaveTextContent('Plan added. It applies from your next workout.');
    await waitFor(() => expect(screen.getByTestId('template-in-plans')).toHaveTextContent('In your plans · in use'));
    expect(screen.queryByTestId('template-use')).toBeNull();
    expect(screen.queryByTestId('template-add')).toBeNull();
  });

  it('an unknown template id says so', async () => {
    await renderRouter(routes, { initialUrl: '/settings/plan-template?id=nope' });
    expect(await screen.findByTestId('template-missing')).toBeTruthy();
  });
});
