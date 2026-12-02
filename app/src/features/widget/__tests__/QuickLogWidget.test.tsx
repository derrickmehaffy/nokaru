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
  LABEL_MIN_FIT,
  LABEL_SP,
  labelEm,
  labelFits,
  MIN_TARGET_DP,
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
// QA 1's pre-release pass, density 624 plus the largest font, a 2-cell widget: the launcher reported
// at least 200 dp (three buttons then), while the widget is about 120 dp on screen (WIDGETFU2 device
// check), so the drawing was shrunk to fit and each button was about 40 dp.
const DENSITY_624_2X1_WIDTHS = [200, 212, 242, 300, 380];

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

  it('the boundaries at normal text: 2 from 120 dp, 3 from 218, 4 from 286, each 48 dp or more', () => {
    expect(quickLogRows(119, 84)).toEqual([['meal']]);
    expect(quickLogRows(120, 84)).toEqual([['meal', 'water']]);
    expect(quickLogRows(217, 84)).toEqual([['meal', 'water']]);
    expect(quickLogRows(218, 84)).toEqual([['meal', 'water', 'start']]);
    expect(quickLogRows(285, 84)).toEqual([['meal', 'water', 'start']]);
    expect(quickLogRows(286, 84)).toEqual([['meal', 'weight', 'water', 'start']]);
    for (const w of [120, 218, 286]) {
      expect(actionCellSize(w, 84, quickLogRows(w, 84)).w).toBeGreaterThanOrEqual(MIN_TARGET_DP);
    }
  });

  it('font scale omitted, zero or not a number reads as normal text', () => {
    for (const s of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(quickLogRows(242, 84, s)).toEqual([['meal', 'water', 'start']]);
    }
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

describe('large text and display size: fewer, wider buttons', () => {
  const actions = (w: number, h: number, fontScale: number) =>
    clickables(buildWidgetTree(renderQuickLog({ mode: 'ready', width: w, height: h, token: TOKEN, fontScale }).dark)).map(
      (c) => props(c).clickActionData?.action,
    );
  /** Every action is ≥ 48 dp and its label fits on one line at no less than LABEL_MIN_FIT of its size. */
  function expectRoomy(w: number, h: number, fontScale: number) {
    const rows = quickLogRows(w, h, fontScale);
    const cell = actionCellSize(w, h, rows);
    expect(cell.w).toBeGreaterThanOrEqual(MIN_TARGET_DP);
    for (const a of rows.flat()) expect(labelFits(a, cell.w, fontScale)).toBe(true);
  }

  it('the 2 × 1, 3 × 1 and 4 × 1 results at normal text are unchanged', () => {
    expect(actions(...COVER['2x1'], 1)).toEqual(['meal', 'water']);
    expect(actions(...COVER['3x1'], 1)).toEqual(['meal', 'water', 'start']);
    expect(actions(...COVER['4x1'], 1)).toEqual(['meal', 'weight', 'water', 'start']);
    expect(actions(...COVER['4x2'], 1)).toEqual(['meal', 'weight', 'water', 'start']);
    expect(quickLogRows(...COVER['2x2'], 1)).toEqual([
      ['meal', 'water'],
      ['weight', 'start'],
    ]);
  });

  it('density 624 at font 2.0 (QA 1): a 2-cell widget reported at 200 dp or more shows Log meal · + Water, not three 40 dp buttons', () => {
    for (const w of DENSITY_624_2X1_WIDTHS) {
      expect(actions(w, 84, 2)).toEqual(['meal', 'water']);
      expectRoomy(w, 84, 2);
      // Two buttons have room to spare: each is over half again the 48 dp minimum, so even drawn
      // at 120 / 200 of its size (the shrink QA saw) a button stays above 48 dp
      expect(actionCellSize(w, 84, quickLogRows(w, 84, 2)).w * (120 / 200)).toBeGreaterThanOrEqual(MIN_TARGET_DP);
    }
    // Before (the old width-only rule) the same 200 dp got three
    expect(actionCellSize(200, 84, [['meal', 'water', 'start']]).w * (120 / 200)).toBeLessThan(MIN_TARGET_DP);
  });

  it('font 2.0: the boundaries (one button below 195 dp, two from 195, three from 381) and 48 dp everywhere', () => {
    expect(quickLogRows(194, 84, 2)).toEqual([['meal']]);
    expect(quickLogRows(195, 84, 2)).toEqual([['meal', 'water']]);
    expect(quickLogRows(380, 84, 2)).toEqual([['meal', 'water']]);
    expect(quickLogRows(381, 84, 2)).toEqual([['meal', 'water', 'start']]);
    // The cover's 4 × 1 at 200 %: two wide buttons
    expect(actions(...COVER['4x1'], 2)).toEqual(['meal', 'water']);
    // The cover's 2 × 1 at 200 %: Log meal alone, the full width
    expect(actions(...COVER['2x1'], 2)).toEqual(['meal']);
    // 4 × 2 at 200 %: the four, two by two, rather than one cramped row
    expect(quickLogRows(...COVER['4x2'], 2)).toEqual([
      ['meal', 'water'],
      ['weight', 'start'],
    ]);
    for (let w = 110; w <= 420; w++) for (const h of [84, 168]) expectRoomy(w, h, 2);
  });

  it('at every font step and width, each button is ≥ 48 dp and its label fits', () => {
    for (const s of [0.85, 1, 1.15, 1.3, 1.5, 1.8, 2]) {
      for (let w = 110; w <= 420; w++) for (const h of [84, 168]) expectRoomy(w, h, s);
    }
  });

  it('a label fits when, shrunk to LABEL_MIN_FIT, it is no wider than the button less its padding', () => {
    const em = labelEm('Start workout');
    const need = em * LABEL_SP * LABEL_MIN_FIT + 8;
    expect(labelFits('start', Math.ceil(need), 1)).toBe(true);
    expect(labelFits('start', Math.floor(need) - 1, 1)).toBe(false);
    expect(labelFits('start', Math.ceil(need), 2)).toBe(false);
  });

  it('the draw task passes the font scale from the screen info', async () => {
    Storage.setItemSync(WIDGET_MODE_KEY, 'ready');
    const renderWidget = jest.fn();
    const [width, height] = COVER['4x1'];
    const screenInfo = { screenHeightDp: 0, screenWidthDp: 0, density: 3.9, densityDpi: 624, fontScale: 2 };
    await quickLogTaskHandler({
      widgetInfo: { widgetName: QUICK_LOG_WIDGET, widgetId: 7, width, height, screenInfo },
      widgetAction: 'WIDGET_UPDATE',
      renderWidget,
    });
    expect(clickables(buildWidgetTree(renderWidget.mock.calls[0][0].dark)).map((c) => props(c).clickActionData?.action)).toEqual([
      'meal',
      'water',
    ]);
    Storage.removeItemSync(WIDGET_MODE_KEY);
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
