/**
 * The quick-log widget's JSX, through the library's own tree builder (what the native side
 * draws): the actions at each size, their content descriptions and click data, both themes, the
 * signed-out face, and the headless draw task.
 */
import Storage from 'expo-sqlite/kv-store';
// The library's builder: the same tree the native module receives.
import { buildWidgetTree, type WidgetTree } from 'react-native-android-widget/src/api/build-widget-tree';

import { tokens } from '@/theme/tokens';

import { widgetCopy } from '../copy';
import {
  actionCellSize,
  QUICK_LOG_WIDGET,
  quickLogRows,
  renderQuickLog,
  WIDGET_CLICK_ACTION,
} from '../QuickLogWidget';
import { WIDGET_MODE_KEY } from '../store';
import { quickLogTaskHandler } from '../task';
import { WIDGET_TOKEN_KEY } from '../token';

jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<typeof import('crypto')>('crypto').randomBytes(n)),
}));

type Props = {
  clickAction?: string;
  clickActionData?: Record<string, unknown>;
  accessibilityLabel?: string;
  text?: string;
  backgroundColor?: string;
};
const props = (n: WidgetTree) => n.props as Props;
const walk = (n: WidgetTree): WidgetTree[] => [n, ...(n.children ?? []).flatMap(walk)];
const clickables = (n: WidgetTree) => walk(n).filter((x) => props(x).clickAction);
const texts = (n: WidgetTree) => walk(n).map((x) => props(x).text).filter(Boolean);

const TOKEN = 'ab'.repeat(32);
// What the Pixel launcher reported on the folded Fold's cover (device check, #395).
const COVER = {
  '2x1': [156, 84],
  '3x1': [242, 84],
  '4x1': [327, 84],
  '4x2': [327, 168],
  '2x2': [156, 168],
} as const;

function draw(size: keyof typeof COVER, mode: 'ready' | 'signedOut' = 'ready', theme: 'light' | 'dark' = 'dark') {
  const [width, height] = COVER[size];
  return buildWidgetTree(renderQuickLog({ mode, width, height, token: TOKEN })[theme]);
}

describe('the actions at each size', () => {
  it('2 × 1: Log meal and + Water', () => {
    const tree = draw('2x1');
    expect(clickables(tree).map((c) => props(c).clickActionData?.action)).toEqual(['meal', 'water']);
    expect(texts(tree)).toEqual(['Log meal', '+ Water']);
  });

  it('3 × 1: Log meal · + Water · Start workout (no Weigh in)', () => {
    const tree = draw('3x1');
    expect(clickables(tree).map((c) => props(c).clickActionData?.action)).toEqual(['meal', 'water', 'start']);
    expect(texts(tree)).toEqual(['Log meal', '+ Water', 'Start workout']);
    expect(clickables(tree).map((c) => props(c).accessibilityLabel)).toEqual([
      'Log a meal in Nokaru',
      'Add water in Nokaru',
      'Start a workout in Nokaru',
    ]);
  });

  it('the narrowest 3 × 1 and 4 × 1 still give 48 dp each', () => {
    for (const w of [200, 290]) {
      const rows = quickLogRows(w, 84);
      expect(actionCellSize(w, 84, rows).w).toBeGreaterThanOrEqual(48);
    }
    expect(quickLogRows(199, 84)).toEqual([['meal', 'water']]);
    expect(quickLogRows(289, 84)).toEqual([['meal', 'water', 'start']]);
  });

  it('buttons in a row are equal width (width 0, weight 1) and labels stay on one line', () => {
    for (const size of ['2x1', '3x1', '4x1'] as const) {
      const tree = draw(size);
      for (const c of clickables(tree)) {
        expect(c.props).toMatchObject({ width: 0, weight: 1 });
        const label = walk(c).find((x) => x.type === 'TextWidget')!;
        expect(label.props).toMatchObject({ maxLines: 1, adjustsFontSizeToFit: true });
      }
    }
  });

  it('4 × 1 (default): Log meal · Weigh in · + Water · Start workout', () => {
    const tree = draw('4x1');
    expect(clickables(tree).map((c) => props(c).clickActionData?.action)).toEqual(['meal', 'weight', 'water', 'start']);
    expect(texts(tree)).toEqual(['Log meal', 'Weigh in', '+ Water', 'Start workout']);
  });

  it('4 × 2: the same four (no numbers line yet); 2 × 2: the four, two by two', () => {
    expect(clickables(draw('4x2')).map((c) => props(c).clickActionData?.action)).toEqual(['meal', 'weight', 'water', 'start']);
    expect(quickLogRows(...COVER['2x2'])).toEqual([
      ['meal', 'water'],
      ['weight', 'start'],
    ]);
    expect(clickables(draw('2x2'))).toHaveLength(4);
  });

  it('every action is at least 48 dp on the cover, at each size', () => {
    for (const [w, h] of Object.values(COVER)) {
      const cell = actionCellSize(w, h, quickLogRows(w, h));
      expect(cell.w).toBeGreaterThanOrEqual(48);
      expect(cell.h).toBeGreaterThanOrEqual(48);
    }
  });

  it('each action has its content description and the widget click with action and token', () => {
    const tree = draw('4x1');
    expect(clickables(tree).map((c) => props(c).accessibilityLabel)).toEqual([
      'Log a meal in Nokaru',
      'Log your weight in Nokaru',
      'Add water in Nokaru',
      'Start a workout in Nokaru',
    ]);
    for (const c of clickables(tree)) {
      expect(props(c).clickAction).toBe(WIDGET_CLICK_ACTION);
      expect(Object.keys(props(c).clickActionData ?? {}).sort()).toEqual(['action', 'token']);
      expect(props(c).clickActionData?.token).toBe(TOKEN);
    }
  });

  it('without a token the actions still open the app (untrusted): no token key at all', () => {
    const tree = buildWidgetTree(renderQuickLog({ mode: 'ready', width: 327, height: 84, token: null }).dark);
    for (const c of clickables(tree)) expect(props(c).clickActionData).toEqual({ action: props(c).clickActionData?.action });
  });

  it('follows the system theme with the app colours', () => {
    const bg = (theme: 'light' | 'dark') => props(draw('4x1', 'ready', theme)).backgroundColor?.toUpperCase();
    expect(bg('dark')).toBe(tokens.dark.surface.toUpperCase());
    expect(bg('light')).toBe(tokens.light.surface.toUpperCase());
  });
});

describe('signed out, or no profile', () => {
  it('one "Open Nokaru to get started" that opens the app, at every size', () => {
    for (const size of Object.keys(COVER) as (keyof typeof COVER)[]) {
      const tree = draw(size, 'signedOut');
      const c = clickables(tree);
      expect(c).toHaveLength(1);
      expect(props(c[0]).clickAction).toBe('OPEN_APP');
      expect(props(c[0]).accessibilityLabel).toBe(widgetCopy['signedOut.a11y']);
      expect(texts(tree)).toEqual(['Open Nokaru to get started']);
      // Nothing about the account, and no token
      expect(JSON.stringify(tree)).not.toContain(TOKEN);
    }
  });
});

describe('the headless draw task', () => {
  beforeEach(() => {
    Storage.removeItemSync(WIDGET_MODE_KEY);
    Storage.removeItemSync(WIDGET_TOKEN_KEY);
  });
  const info = { widgetName: QUICK_LOG_WIDGET, widgetId: 7, width: 288, height: 84, screenInfo: {} as never };

  it('draws from the store: signed out by default, the actions with the stored token when ready', async () => {
    const renderWidget = jest.fn();
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_ADDED', renderWidget });
    expect(texts(buildWidgetTree(renderWidget.mock.calls[0][0].dark))).toEqual(['Open Nokaru to get started']);
    expect(Storage.getItemSync(WIDGET_TOKEN_KEY)).toBeNull();

    Storage.setItemSync(WIDGET_MODE_KEY, 'ready');
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_RESIZED', renderWidget });
    const tree = buildWidgetTree(renderWidget.mock.calls[1][0].light);
    const token = Storage.getItemSync(WIDGET_TOKEN_KEY);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(clickables(tree).every((c) => props(c).clickActionData?.token === token)).toBe(true);
  });

  it('a click payload is never acted on, and a deleted widget is not drawn', async () => {
    const renderWidget = jest.fn();
    await quickLogTaskHandler({
      widgetInfo: info,
      widgetAction: 'WIDGET_CLICK',
      clickAction: 'NOKARU_OPEN',
      clickActionData: { action: 'water', token: 'x' },
      renderWidget,
    });
    expect(renderWidget).toHaveBeenCalledTimes(1);
    await quickLogTaskHandler({ widgetInfo: info, widgetAction: 'WIDGET_DELETED', renderWidget });
    await quickLogTaskHandler({ widgetInfo: { ...info, widgetName: 'Other' }, widgetAction: 'WIDGET_UPDATE', renderWidget });
    expect(renderWidget).toHaveBeenCalledTimes(1);
  });
});
