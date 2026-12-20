/**
 * The "left today" widget (#951): one number, protein or calories left, from a numbers-only kv
 * snapshot that Today writes. Shown only when signed in, the snapshot is for today, the
 * eating-disorder setting is off and a choice was made at placement; "done for today" when a
 * target is met, never a negative number or "over"; cleared on sign-out. Synthetic figures only.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { buildWidgetTree, type WidgetTree } from 'react-native-android-widget/src/api/build-widget-tree';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { mealEntries } from '@/data/schema';
import { useProfile } from '@/state/profile';

import { leftCopy } from '../leftCopy';
import { LeftTodayConfig } from '../LeftTodayConfig';
import { leftViewNow } from '../leftTodayDraw';
import { LEFT_TODAY_WIDGET, leftLines, leftView, renderLeftToday } from '../LeftTodayWidget';
import { LEFT_CHOICE_PREFIX, LEFT_KEY, leftFor, leftForToday, readLeftChoice, readLeftSnapshot, writeLeftChoice, writeLeftSnapshot } from '../leftToday';
import { installLeftTodaySync, refreshLeftToday } from '../leftTodaySync';
import { resetWidgetForSignOut, WIDGET_MODE_KEY } from '../store';
import { quickLogTaskHandler } from '../task';

jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<typeof import('crypto')>('crypto').randomBytes(n)),
}));

type Props = { clickAction?: string; accessibilityLabel?: string; text?: string };
const props = (n: WidgetTree) => n.props as Props;
const walk = (n: WidgetTree): WidgetTree[] => [n, ...(n.children ?? []).flatMap(walk)];
const texts = (n: WidgetTree) => walk(n).map((x) => props(x).text).filter(Boolean);

const TODAY = '2031-05-14';
const profileWith = (extra: Record<string, unknown> = {}) => ({ timezone: 'UTC', ...extra }) as never;

beforeEach(() => {
  setClock(() => Date.parse(`${TODAY}T15:00:00.000Z`));
  for (const k of [LEFT_KEY, WIDGET_MODE_KEY, `${LEFT_CHOICE_PREFIX}5`]) Storage.removeItemSync(k);
  useProfile.setState({ profile: profileWith() });
});
afterEach(() => setClock(null));

describe('the snapshot', () => {
  it('leftFor: what is left of each target, whole numbers, never below 0; null without targets', () => {
    expect(leftFor({ calories: 1210.4, proteinG: 71.6 }, { calories: 1900, proteinG: 110 })).toEqual({ proteinLeftG: 38, kcalLeft: 690 });
    expect(leftFor({ calories: 2300, proteinG: 140 }, { calories: 1900, proteinG: 110 })).toEqual({ proteinLeftG: 0, kcalLeft: 0 });
    expect(leftFor({ calories: 0, proteinG: 0 }, null)).toBeNull();
  });

  it('is numbers only, read back for today only, and a bad or old one shows nothing', () => {
    expect(writeLeftSnapshot({ date: TODAY, proteinLeftG: 38, kcalLeft: 690 })).toBe(true);
    expect(writeLeftSnapshot({ date: TODAY, proteinLeftG: 38, kcalLeft: 690 })).toBe(false); // unchanged: no redraw
    expect(Object.keys(JSON.parse(Storage.getItemSync(LEFT_KEY) as string)).sort()).toEqual(['date', 'kcalLeft', 'proteinLeftG']);
    expect(leftForToday(TODAY)).toEqual({ date: TODAY, proteinLeftG: 38, kcalLeft: 690 });
    expect(leftForToday('2031-05-15')).toBeNull();
    Storage.setItemSync(LEFT_KEY, '{"date":"x","proteinLeftG":1,"kcalLeft":2}');
    expect(readLeftSnapshot()).toBeNull();
    expect(writeLeftSnapshot(null)).toBe(true);
    expect(Storage.getItemSync(LEFT_KEY)).toBeNull();
  });

  it('sign-out (and every wipe) clears it', () => {
    writeLeftSnapshot({ date: TODAY, proteinLeftG: 38, kcalLeft: 690 });
    resetWidgetForSignOut();
    expect(Storage.getItemSync(LEFT_KEY)).toBeNull();
  });
});

describe('what the widget shows', () => {
  const left = { proteinLeftG: 38, kcalLeft: 1250 };
  it('a number only when signed in, chosen, not hidden and for today', () => {
    expect(leftView({ ready: true, hidden: false, choice: 'protein', left })).toEqual({ kind: 'number', choice: 'protein', n: 38 });
    expect(leftView({ ready: true, hidden: false, choice: 'kcal', left })).toEqual({ kind: 'number', choice: 'kcal', n: 1250 });
    for (const a of [
      { ready: false, hidden: false, choice: 'protein' as const, left },
      { ready: true, hidden: true, choice: 'protein' as const, left },
      { ready: true, hidden: false, choice: null, left },
      { ready: true, hidden: false, choice: 'protein' as const, left: null },
    ])
      expect(leftView(a)).toEqual({ kind: 'open' });
  });

  it('a met target says "done for today": never 0 left, never negative, never "over"', () => {
    const v = leftView({ ready: true, hidden: false, choice: 'kcal', left: { proteinLeftG: 5, kcalLeft: 0 } });
    expect(v).toEqual({ kind: 'done', choice: 'kcal' });
    const lines = leftLines(v);
    expect(lines.small).toBe('Calories: done for today');
    expect(JSON.stringify(lines)).not.toMatch(/-\d|over/i);
  });

  it('draws the number large and the unit small, in both themes, and opens the app', () => {
    const view = leftView({ ready: true, hidden: false, choice: 'kcal', left });
    for (const theme of ['light', 'dark'] as const) {
      const tree = buildWidgetTree(renderLeftToday(view)[theme]);
      expect(texts(tree)).toEqual(['1,250', 'kcal left']);
      expect(props(tree).clickAction).toBe('OPEN_APP');
      expect(props(tree).accessibilityLabel).toBe('1,250 kcal left. Opens Nokaru');
    }
    expect(texts(buildWidgetTree(renderLeftToday(leftView({ ready: true, hidden: false, choice: 'protein', left })).dark))).toEqual(['38 g', 'protein left']);
    expect(texts(buildWidgetTree(renderLeftToday({ kind: 'open' }).dark))).toEqual(['Open Nokaru']);
  });

  it('leftViewNow reads the stores: the eating-disorder setting hides the number', () => {
    Storage.setItemSync(WIDGET_MODE_KEY, 'ready');
    writeLeftSnapshot({ date: TODAY, proteinLeftG: 38, kcalLeft: 690 });
    writeLeftChoice(5, 'protein');
    expect(leftViewNow(5)).toEqual({ kind: 'number', choice: 'protein', n: 38 });
    useProfile.setState({ profile: profileWith({ eatingDisorderSafe: true }) });
    expect(leftViewNow(5)).toEqual({ kind: 'open' });
  });
});

describe('the draw task and the configuration screen', () => {
  const info = { widgetName: LEFT_TODAY_WIDGET, widgetId: 5, width: 156, height: 84, screenInfo: {} as never };

  it('the task draws it from the stores, and forgets its choice when it is removed', async () => {
    Storage.setItemSync(WIDGET_MODE_KEY, 'ready');
    writeLeftSnapshot({ date: TODAY, proteinLeftG: 38, kcalLeft: 690 });
    writeLeftChoice(5, 'kcal');
    const renderWidget = jest.fn();
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_UPDATE', renderWidget });
    expect(texts(buildWidgetTree(renderWidget.mock.calls[0][0].dark))).toEqual(['690', 'kcal left']);
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_DELETED', renderWidget });
    expect(renderWidget).toHaveBeenCalledTimes(1);
    expect(readLeftChoice(5)).toBeNull();
  });

  it('placing it asks which number; a choice is stored and drawn, Cancel adds nothing', async () => {
    const renderWidget = jest.fn();
    const setResult = jest.fn();
    await render(<LeftTodayConfig widgetInfo={info} renderWidget={renderWidget} setResult={setResult} />);
    expect(screen.getByText(leftCopy['config.title'])).toBeOnTheScreen();
    expect(screen.getByText(leftCopy['config.note'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Protein left' }));
    expect(readLeftChoice(5)).toBe('protein');
    expect(renderWidget).toHaveBeenCalledTimes(1);
    expect(setResult).toHaveBeenCalledWith('ok');
  });

  it('with the eating-disorder setting on, it says the widget is off and offers only Cancel', async () => {
    useProfile.setState({ profile: profileWith({ eatingDisorderSafe: true }) });
    const setResult = jest.fn();
    await render(<LeftTodayConfig widgetInfo={info} renderWidget={jest.fn()} setResult={setResult} />);
    expect(screen.getByText(leftCopy['config.off'])).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Protein left' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(setResult).toHaveBeenCalledWith('cancel');
    expect(readLeftChoice(5)).toBeNull();
  });
});

describe('kept current from anywhere, and never overnight (QA 2 on #1022)', () => {
  // Synthetic profile: targets 1,560 kcal and 125 g protein
  const PROFILE = {
    documentId: 'p1',
    updatedAt: `${TODAY}T08:00:00.000Z`,
    heightCm: 180,
    birthDate: '1990-01-01',
    formulaBasis: 'average',
    activityLevel: 'sedentary',
    startWeightKg: 80,
    goalWeightKg: 70,
    startDate: '2031-05-01',
    calorieTarget: 1560,
    proteinTargetG: 125,
    stepsTarget: null,
    units: 'metric',
    timezone: 'UTC',
    theme: 'dark',
  } as never;
  let db: Db;
  let n = 0;
  const meal = (localDate: string, calories: number, proteinG: number) =>
    db
      .insert(mealEntries)
      .values({ clientId: `m${n++}`, updatedAt: `${localDate}T12:00:00.000Z`, eatenAt: `${localDate}T12:00:00.000Z`, localDate, slot: 'lunch', description: 'a sample meal', calories, proteinG, source: 'manual' } as never)
      .run();
  beforeEach(() => {
    db = createDb('memory');
    setDbChangeSource(memoryChangeSource(db));
    useProfile.setState({ profile: PROFILE });
    Storage.setItemSync(WIDGET_MODE_KEY, 'ready');
    writeLeftChoice(5, 'kcal');
  });
  afterAll(() => setDbChangeSource(null));

  it('a meal logged on any screen updates the snapshot (no Today needed)', async () => {
    const off = installLeftTodaySync(db);
    expect(readLeftSnapshot()).toEqual({ date: TODAY, proteinLeftG: 125, kcalLeft: 1560 });
    meal(TODAY, 500, 40);
    meal('2031-05-13', 900, 10); // another day: not counted
    await Promise.resolve();
    await Promise.resolve();
    expect(readLeftSnapshot()).toEqual({ date: TODAY, proteinLeftG: 85, kcalLeft: 1060 });
    off();
  });

  it('the eating-disorder setting clears it, wherever the profile changed', () => {
    refreshLeftToday(db);
    expect(readLeftSnapshot()).not.toBeNull();
    useProfile.setState({ profile: { ...(PROFILE as object), eatingDisorderSafe: true } as never });
    refreshLeftToday(db);
    expect(readLeftSnapshot()).toBeNull();
  });

  it('at midnight with the app running, the new day’s numbers are written without a meal', async () => {
    jest.useFakeTimers();
    try {
      meal(TODAY, 500, 40);
      const off = installLeftTodaySync(db);
      expect(readLeftSnapshot()?.date).toBe(TODAY);
      setClock(() => Date.parse('2031-05-15T00:00:30.000Z'));
      jest.advanceTimersByTime(60_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(readLeftSnapshot()).toEqual({ date: '2031-05-15', proteinLeftG: 125, kcalLeft: 1560 });
      off();
    } finally {
      jest.useRealTimers();
    }
  });

  it('after midnight the periodic redraw shows "Open Nokaru", not yesterday’s number', async () => {
    refreshLeftToday(db);
    const info = { widgetName: LEFT_TODAY_WIDGET, widgetId: 5, width: 156, height: 84, screenInfo: {} as never };
    const renderWidget = jest.fn();
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_UPDATE', renderWidget });
    expect(texts(buildWidgetTree(renderWidget.mock.calls[0][0].dark))).toEqual(['1,560', 'kcal left']);
    setClock(() => Date.parse('2031-05-15T00:20:00.000Z'));
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_UPDATE', renderWidget });
    expect(texts(buildWidgetTree(renderWidget.mock.calls[1][0].dark))).toEqual(['Open Nokaru']);
  });
});

