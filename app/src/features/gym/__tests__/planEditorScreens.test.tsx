/**
 * The plan editor's screens (training-plans.md §7a, #1002): the plan editor and the day editor on
 * the cover (one column, the day pushed) and the inner screen (the day beside the days), Save's
 * reason line, the own-plan notice, the weeks floor, lighter weeks, supersets and the lift picker in
 * planning mode. Plan and day names here are made up.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { PLAN_TEMPLATES, type PlanDay } from '@nokaru/shared';
import { Keyboard } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import DayRoute from '@/app/settings/plan-edit-day';
import EditRoute from '@/app/settings/plan-edit';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

import { addLift, blankDraft, editableDraft, setName, templateDraft } from '../planEditor';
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
const routes = { _layout: Root, 'settings/plan-edit': EditRoute, 'settings/plan-edit-day': DayRoute };
const ops = () => db.select().from(outbox).all().map((o) => [o.entity, o.clientId, o.op, o.payload] as const);
const openEditor = () => renderRouter(routes, { initialUrl: '/settings/plan-edit' });

function insertPlan(over: Partial<typeof trainingPlans.$inferInsert> = {}) {
  db.insert(trainingPlans)
    .values({ clientId: 'p1', documentId: 'd1', updatedAt: AT, deletedAt: null, name: 'Example plan', source: 'scratch', templateId: null, weeks: T.plan.weeks, days: T.plan.days, weekdays: null, lighterWeeks: [], weekSets: [], lighterLoadPct: null, active: false, revision: 2, ...over })
    .run();
  return editableDraft(db.select().from(trainingPlans).all()[0]!)!;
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

describe('the plan editor', () => {
  it('leaving the editor drops the draft: nothing was written', async () => {
    usePlanEditor.getState().open(blankDraft('Day A'));
    const r = await openEditor();
    expect(await screen.findByTestId('plan-edit-name')).toBeTruthy();
    await r.unmount();
    await waitFor(() => expect(usePlanEditor.getState().draft).toBeNull());
  });

  it('says so when no plan is open', async () => {
    await openEditor();
    expect(await screen.findByTestId('plan-editor-none')).toHaveTextContent('There is no plan open to edit.');
  });

  it('a template copy: weeks, a lighter week said in words, then one create on Save', async () => {
    usePlanEditor.getState().open(templateDraft(T.id)!);
    await openEditor();
    expect(await screen.findByTestId('plan-edit-weeks')).toHaveTextContent(`${T.plan.weeks} weeks`);
    await fireEvent.press(screen.getByLabelText('More weeks'));
    expect(screen.getByTestId('plan-edit-weeks')).toHaveTextContent(`${T.plan.weeks + 1} weeks`);
    await fireEvent.press(screen.getByTestId('plan-edit-lighter-4'));
    expect(screen.getByTestId('plan-edit-lighter-4')).toHaveTextContent(/Week 4, lighter$/);
    expect(screen.queryByTestId('plan-edit-own')).toBeNull();
    await fireEvent.press(screen.getByTestId('plan-edit-save'));
    const o = ops();
    expect(o).toHaveLength(1);
    expect(o[0]![2]).toBe('create');
    expect(o[0]![3]).toMatchObject({ source: 'copy', templateId: null, weeks: T.plan.weeks + 1, lighterWeeks: [4] });
    expect(usePlanEditor.getState().draft).toBeNull();
  });

  it('a blank plan says why it can’t save yet, and Save writes nothing', async () => {
    usePlanEditor.getState().open(blankDraft('Day A'));
    await openEditor();
    expect(await screen.findByTestId('plan-edit-blocked')).toHaveTextContent('Give the plan a name to save it');
    await fireEvent.changeText(screen.getByTestId('plan-edit-name'), 'Example plan');
    expect(screen.getByTestId('plan-edit-blocked')).toHaveTextContent('Day 1 needs a lift to save it');
    expect(screen.getByTestId('plan-edit-save').props.accessibilityHint).toBe('Day 1 needs a lift to save it');
    await fireEvent.press(screen.getByTestId('plan-edit-save'));
    expect(ops()).toEqual([]);
  });

  it('a template plan says "Editing makes this your own plan" once its content changes, and saves as a copy', async () => {
    usePlanEditor.getState().open(insertPlan({ source: 'template', templateId: T.id }));
    await openEditor();
    await fireEvent.changeText(await screen.findByTestId('plan-edit-name'), 'Renamed plan');
    expect(screen.queryByTestId('plan-edit-own')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Fewer weeks'));
    expect(screen.getByTestId('plan-edit-own')).toHaveTextContent('Editing makes this your own plan');
    await fireEvent.press(screen.getByTestId('plan-edit-save'));
    expect(ops()[0]![3]).toMatchObject({ name: 'Renamed plan', source: 'copy', templateId: null });
  });

  it('weeks stop at a lift’s week-by-week reps, and say why', async () => {
    const days = structuredClone(T.plan.days) as PlanDay[];
    days[0]!.lifts[0]!.repsByWeek = [{ fromWeek: T.plan.weeks, repMin: 6, repMax: 8 }];
    usePlanEditor.getState().open(insertPlan({ days }));
    await openEditor();
    await fireEvent.press(await screen.findByLabelText('Fewer weeks'));
    expect(screen.getByTestId('plan-edit-weeks')).toHaveTextContent(`${T.plan.weeks} weeks`);
    expect(screen.getByTestId('plan-edit-weeks-floor')).toHaveTextContent(`Week-by-week reps run to week ${T.plan.weeks}, so the plan keeps at least ${T.plan.weeks} weeks. Change them on the web.`);
  });

  it('days: add, move with their names read, remove; the last one stays', async () => {
    usePlanEditor.getState().open(blankDraft('Day A'));
    await openEditor();
    await fireEvent.press(await screen.findByTestId('plan-edit-add-day'));
    const draft = () => usePlanEditor.getState().draft!;
    expect(draft().days.map((d) => d.name)).toEqual(['Day A', 'Day 2']);
    await fireEvent.press(screen.getByLabelText('Move Day 2 up'));
    expect(draft().days.map((d) => d.name)).toEqual(['Day 2', 'Day A']);
    await fireEvent.press(screen.getByLabelText('Remove Day A'));
    expect(draft().days.map((d) => d.name)).toEqual(['Day 2']);
    expect(screen.queryByTestId('plan-edit-day-0-remove')).toBeNull();
  });

  it('another device’s change: the save stops and offers Reload, which loads the latest', async () => {
    usePlanEditor.getState().open(insertPlan());
    await openEditor();
    await fireEvent.changeText(await screen.findByTestId('plan-edit-name'), 'Renamed plan');
    db.update(trainingPlans).set({ revision: 3, name: 'From the web' }).run();
    await fireEvent.press(screen.getByTestId('plan-edit-save'));
    expect(screen.getByTestId('plan-edit-problem')).toHaveTextContent('This plan changed on another device. Reload it to see the latest.');
    expect(ops()).toEqual([]);
    await fireEvent.press(screen.getByTestId('plan-edit-reload'));
    expect(usePlanEditor.getState().draft).toMatchObject({ name: 'From the web', baseRevision: 3 });
  });
});

describe('the day editor', () => {
  it('on the cover, Edit opens the day; a lift is added from the picker with nothing asked', async () => {
    usePlanEditor.getState().open(blankDraft('Day A'));
    await openEditor();
    await fireEvent.press(await screen.findByTestId('plan-edit-day-0-edit'));
    expect(await screen.findByTestId('plan-day-editor')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('plan-day-add'));
    await fireEvent.changeText(await screen.findByTestId('picker-search'), 'back squat barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-back-squat'));
    expect(screen.queryByTestId('picker-safeties')).toBeNull();
    await waitFor(() => expect(usePlanEditor.getState().draft!.days[0]!.lifts.map((l) => l.exerciseId)).toEqual(['barbell-back-squat']));
    expect(screen.getByTestId('plan-day-cap')).toHaveTextContent(/Up to \d+ of 60 sets a workout/);
  });

  it('warm-up and finisher minutes step; the day’s name is the user’s text', async () => {
    usePlanEditor.getState().open(blankDraft('Day A'));
    await renderRouter(routes, { initialUrl: '/settings/plan-edit-day?key=day-1' });
    await fireEvent.press(await screen.findByLabelText('Longer warm-up'));
    expect(screen.getByTestId('plan-day-warmup')).toHaveTextContent('6 min');
    await fireEvent.press(screen.getByLabelText('Shorter finisher'));
    expect(screen.getByTestId('plan-day-finisher')).toHaveTextContent('0 min');
    await fireEvent.changeText(screen.getByTestId('plan-day-name'), 'Legs');
    expect(usePlanEditor.getState().draft!.days[0]!.name).toBe('Legs');
  });

  it('a superset’s lifts aren’t moved apart, and say they’re in one; week-by-week values say they’re on the web', async () => {
    const days = structuredClone(T.plan.days) as PlanDay[];
    const [a, b, c] = days[0]!.lifts;
    days[0]!.supersets = [{ keys: [a!.key, b!.key], restBetweenSec: 0, restAfterSec: 90 }];
    usePlanEditor.getState().open(insertPlan({ days }));
    await renderRouter(routes, { initialUrl: `/settings/plan-edit-day?key=${days[0]!.key}` });
    expect(await screen.findByTestId(`plan-day-lift-${b!.key}-super`)).toHaveTextContent('In a superset');
    // Any move that would split the pair or swap its order isn't offered; a lift outside it still moves
    expect(screen.queryByTestId(`plan-day-lift-${a!.key}-down`)).toBeNull();
    expect(screen.queryByTestId(`plan-day-lift-${b!.key}-down`)).toBeNull();
    expect(screen.queryByTestId(`plan-day-lift-${c!.key}-up`)).toBeNull();
    expect(screen.getByTestId(`plan-day-lift-${c!.key}-down`)).toBeTruthy();
    // The template's lifts carry week-by-week sets (training-plans.md §4)
    expect(screen.getByTestId(`plan-day-lift-${a!.key}-weekly`)).toHaveTextContent('Changes week by week · on the web');
  });

  it('a day not in the draft says so', async () => {
    usePlanEditor.getState().open(blankDraft('Day A'));
    await renderRouter(routes, { initialUrl: '/settings/plan-edit-day?key=nope' });
    expect(await screen.findByTestId('plan-day-gone')).toHaveTextContent('This day isn’t in the plan any more.');
  });
});

describe('the inner screen', () => {
  it('shows the chosen day beside the days, without leaving the plan', async () => {
    mockDims.value = { width: 840, height: 840, scale: 2, fontScale: 1 };
    usePlanEditor.getState().open(templateDraft(T.id)!);
    await openEditor();
    expect(await screen.findByTestId('plan-day-body')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('plan-edit-day-1-edit'));
    expect(screen.queryByTestId('plan-day-editor')).toBeNull();
    expect(screen.getByTestId('plan-day-name').props.value).toBe(T.plan.days[1]!.name);
  });
});

describe('the lift sheet', () => {
  const withLift = () => setName(addLift(blankDraft('Day A'), 'day-1', 'barbell-deadlift'), 'Example plan');
  const lift = () => usePlanEditor.getState().draft!.days[0]!.lifts[0]!;
  const openSheet = async () => {
    usePlanEditor.getState().open(withLift());
    await renderRouter(routes, { initialUrl: '/settings/plan-edit-day?key=day-1' });
    await fireEvent.press(await screen.findByTestId(`plan-day-lift-${lift().key}-edit`));
    return screen.findByTestId('plan-lift-panel');
  };

  it('sets, reps, rest, warm-up and progression go into the draft, within the schema', async () => {
    await openSheet();
    const before = lift();
    await fireEvent.press(screen.getByLabelText('More sets'));
    await fireEvent.press(screen.getByLabelText('Longer rest'));
    await fireEvent.press(screen.getByTestId('plan-lift-warmup'));
    await fireEvent.press(screen.getByTestId('plan-lift-progression-none'));
    expect(lift()).toMatchObject({ sets: before.sets + 1, restSec: before.restSec + 15, warmup: !before.warmup, progression: 'none' });
    expect(screen.getByTestId('plan-lift-progression-none').props.accessibilityState).toMatchObject({ checked: true });
    // The low end passing the high end takes the high end with it
    for (let i = before.repMin; i <= before.repMax; i += 1) await fireEvent.press(screen.getByLabelText('More reps at the low end'));
    expect(lift().repMin).toBe(lift().repMax);
    await fireEvent.press(screen.getByTestId('plan-lift-done'));
    expect(screen.queryByTestId('plan-lift-panel')).toBeNull();
  });

  it('a start weight on the big number pad, in the user’s unit; cleared again', async () => {
    await openSheet();
    expect(screen.getByTestId('plan-lift-unit')).toHaveTextContent('In lb');
    await fireEvent.press(screen.getByTestId('plan-lift-start'));
    const pad = await screen.findByTestId('number-pad-panel');
    await fireEvent.press(within(pad).getByTestId('pad-key-9'));
    await fireEvent.press(within(pad).getByTestId('pad-key-5'));
    expect(lift().startWeight).toEqual({ weight: 95, unit: 'lb' });
    await fireEvent.press(screen.getByTestId('pad-done'));
    expect(await screen.findByTestId('plan-lift-start')).toHaveTextContent('95 lb');
    expect(screen.getByTestId('plan-lift-start').props.accessibilityLabel).toBe('Start weight, 95 pounds. Change it');
    await fireEvent.press(screen.getByTestId('plan-lift-start-clear'));
    expect(lift().startWeight).toBeNull();
  });

  it('the note is the user’s text, and an empty one is none', async () => {
    await openSheet();
    await fireEvent.changeText(screen.getByTestId('plan-lift-note'), 'Seat on 4');
    expect(lift().note).toBe('Seat on 4');
    await fireEvent.changeText(screen.getByTestId('plan-lift-note'), '');
    expect(lift().note).toBeNull();
  });

  it('a lift with week-by-week values says these may not apply every week', async () => {
    const days = structuredClone(T.plan.days) as PlanDay[];
    usePlanEditor.getState().open(insertPlan({ days }));
    const first = days[0]!.lifts[0]!;
    await renderRouter(routes, { initialUrl: `/settings/plan-edit-day?key=${days[0]!.key}` });
    await fireEvent.press(await screen.findByTestId(`plan-day-lift-${first.key}-edit`));
    expect(await screen.findByTestId('plan-lift-weekly')).toHaveTextContent(/may not apply every week/);
  });
});

describe('QA 2’s #1002 checklist items', () => {
  it('a save message goes once the draft is edited again', async () => {
    usePlanEditor.getState().open(insertPlan());
    await openEditor();
    await fireEvent.changeText(await screen.findByTestId('plan-edit-name'), 'Renamed plan');
    db.update(trainingPlans).set({ revision: 3 }).run();
    await fireEvent.press(screen.getByTestId('plan-edit-save'));
    expect(screen.getByTestId('plan-edit-problem')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('plan-edit-name'), 'Renamed again');
    await waitFor(() => expect(screen.queryByTestId('plan-edit-problem')).toBeNull());
  });

  it('inner screen: removing the day shown beside the days shows the first one', async () => {
    mockDims.value = { width: 840, height: 840, scale: 2, fontScale: 1 };
    usePlanEditor.getState().open(templateDraft(T.id)!);
    await openEditor();
    await fireEvent.press(await screen.findByTestId('plan-edit-day-1-edit'));
    await fireEvent.press(screen.getByTestId('plan-edit-day-1-remove'));
    expect(screen.queryByTestId('plan-day-gone')).toBeNull();
    expect(screen.getAllByTestId('plan-day-name')[0]!.props.value).toBe(T.plan.days[0]!.name);
  });
});

describe('the start-weight pad (QA 2 on #1176)', () => {
  const openPad = async () => {
    usePlanEditor.getState().open(setName(addLift(blankDraft('Day A'), 'day-1', 'barbell-deadlift'), 'Example plan'));
    await renderRouter(routes, { initialUrl: '/settings/plan-edit-day?key=day-1' });
    const key = usePlanEditor.getState().draft!.days[0]!.lifts[0]!.key;
    await fireEvent.press(await screen.findByTestId(`plan-day-lift-${key}-edit`));
    await fireEvent.press(await screen.findByTestId('plan-lift-start'));
    return screen.findByTestId('number-pad-panel');
  };
  const start = () => usePlanEditor.getState().draft!.days[0]!.lifts[0]!.startWeight;

  it('0 is no start weight', async () => {
    const pad = await openPad();
    await fireEvent.press(within(pad).getByTestId('pad-key-0'));
    expect(start()).toBeNull();
  });

  it('past 2000 it says "Max 2000" instead of capping silently', async () => {
    const pad = await openPad();
    for (const k of ['2', '0', '0', '0']) await fireEvent.press(within(pad).getByTestId(`pad-key-${k}`));
    expect(screen.queryByTestId('number-pad-max')).toBeNull();
    await fireEvent.press(within(pad).getByTestId('pad-key-5'));
    expect(screen.getByTestId('number-pad-max')).toHaveTextContent('Max 2000');
    expect(start()).toEqual({ weight: 2000, unit: 'lb' });
    await fireEvent.press(within(pad).getByTestId('pad-key-del'));
    expect(screen.queryByTestId('number-pad-max')).toBeNull();
  });
});

describe('the day editor’s sheets (QA 2 on #1177)', () => {
  // An open sheet hides the screen behind it from screen readers, stand-ins included
  const HIDDEN = { includeHiddenElements: true } as const;
  it('the lift sheet, its pad and the picker are placed against the screen, never inside the scrolled day', async () => {
    usePlanEditor.getState().open(setName(addLift(blankDraft('Day A'), 'day-1', 'barbell-deadlift'), 'Example plan'));
    await renderRouter(routes, { initialUrl: '/settings/plan-edit-day?key=day-1' });
    const key = usePlanEditor.getState().draft!.days[0]!.lifts[0]!.key;
    const body = await screen.findByTestId('plan-day-body');
    await fireEvent.press(screen.getByTestId(`plan-day-lift-${key}-edit`));
    expect(screen.getByTestId('plan-lift-standin', HIDDEN)).toBeTruthy();
    expect(within(body).queryByTestId('plan-lift-standin', HIDDEN)).toBeNull();
    await fireEvent.press(screen.getByTestId('plan-lift-start'));
    expect(screen.getByTestId('number-pad-standin', HIDDEN)).toBeTruthy();
    expect(within(body).queryByTestId('number-pad-standin', HIDDEN)).toBeNull();
  });

  it('picking a lift closes the search keyboard', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    usePlanEditor.getState().open(blankDraft('Day A'));
    await renderRouter(routes, { initialUrl: '/settings/plan-edit-day?key=day-1' });
    const body = await screen.findByTestId('plan-day-body');
    await fireEvent.press(screen.getByTestId('plan-day-add'));
    expect(screen.getByTestId('lift-picker-standin', HIDDEN)).toBeTruthy();
    expect(within(body).queryByTestId('lift-picker-standin', HIDDEN)).toBeNull();
    await fireEvent.changeText(await screen.findByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();
  });
});
