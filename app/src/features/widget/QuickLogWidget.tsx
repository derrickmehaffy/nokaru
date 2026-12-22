'use no memo';
/**
 * The "Nokaru: quick log" home and cover-screen widget (spec 2026-12-02-widgets-design.md §2),
 * drawn by react-native-android-widget from this JSX. Plain functions only: no hooks, and the
 * React Compiler is off for this file ('use no memo'), as the library requires.
 *
 *   2 × 1 (minimum)        Log meal · + Water
 *   3 × 1                  Log meal · + Water · Start workout
 *   4 × 1 (default), 4 × 2 Log meal · Weigh in · + Water · Start workout
 *   2 × 2                  the four, two by two
 * (at normal text on the cover). Buttons in a row are equal width, at least 48 dp, and every label
 * stays on one line; with large text (or a larger display size) the widget shows fewer, wider
 * buttons, down to Log meal · + Water, then Log meal alone (quickLogRows).
 *   signed out / no profile: "Open Nokaru to get started", which opens the app
 *
 * Each action is a deep link handled by the receiver (modules/nokaru-widget-link, QuickLog.kt):
 * `clickActionData` names the action from the whitelist and carries the per-install token, which
 * the receiver passes on as an intent extra (never in the URI). No numbers yet: the widget shows
 * nothing about the account.
 */
import { FlexWidget, SvgWidget, TextWidget, type ColorProp } from 'react-native-android-widget';

import type { Palette } from '@/theme/tokens';

import { widgetCopy } from './copy';
import { widgetPalettes } from './dynamicColours';
import type { WidgetAction } from './links';

export const QUICK_LOG_WIDGET = 'QuickLog';
/** The receiver's custom click action (WidgetLinks.kt CLICK_ACTION). */
export const WIDGET_CLICK_ACTION = 'NOKARU_OPEN';

/** What the widget store says the widget may show. */
export type WidgetMode = 'ready' | 'signedOut';

/** Every action is at least this wide and tall (dp): the cover's touch-target minimum. */
export const MIN_TARGET_DP = 48;
/** From this height (dp) a narrow widget has room for a second row. */
export const TWO_ROWS_MIN_HEIGHT = 150;
/** Outer padding and the gap around each action (dp). */
const PAD = 6;
const GAP = 3;
/** A button's own side padding (dp), each side. */
const BUTTON_PAD_X = 4;
/** The label's size at font scale 1 (sp). */
export const LABEL_SP = 12;
/**
 * A label may shrink (adjustsFontSizeToFit) to this share of its size at the user's font scale,
 * never further: at 200 % text it stays at least 18 sp, not squeezed back down to 12.
 */
export const LABEL_MIN_FIT = 0.75;

/**
 * Rough advance widths (em) of the label font (Roboto, semibold). Generous on purpose: an estimate
 * that errs wide picks fewer, roomier buttons, never a label squeezed below LABEL_MIN_FIT.
 */
function charEm(c: string): number {
  if (/[ iljtfr.,'|!]/.test(c)) return 0.3;
  if (/[mwMW]/.test(c)) return 0.85;
  if (/[A-Z]/.test(c)) return 0.65;
  return 0.55;
}
/** A label's estimated width in em. */
export function labelEm(text: string): number {
  return [...text].reduce((sum, c) => sum + charEm(c), 0);
}

/**
 * The layouts to try, roomiest first; the first whose every action fits wins (quickLogRows).
 * At normal text on the folded Fold's cover this gives 2 × 1 meal · water, 3 × 1 meal · water ·
 * start and 4 × 1 all four; with large text the row drops to fewer, wider buttons.
 */
const LAYOUTS: { rows: WidgetAction[][]; minHeight?: number }[] = [
  { rows: [['meal', 'weight', 'water', 'start']] },
  { rows: [['meal', 'water', 'start']] },
  {
    rows: [
      ['meal', 'water'],
      ['weight', 'start'],
    ],
    minHeight: TWO_ROWS_MIN_HEIGHT,
  },
  { rows: [['meal', 'water']] },
  { rows: [['meal']] },
];

/** The size (dp) each action gets in `rows`, for checking the 48 dp minimum. */
export function actionCellSize(width: number, height: number, rows: WidgetAction[][]): { w: number; h: number } {
  const cols = Math.max(...rows.map((r) => r.length));
  return {
    w: (width - 2 * PAD) / cols - 2 * GAP,
    h: (height - 2 * PAD) / rows.length - 2 * GAP,
  };
}

/**
 * Whether `action`'s label fits on one line in a button `cellWidth` dp wide at `fontScale`,
 * shrunk at most to LABEL_MIN_FIT of its size.
 */
export function labelFits(action: WidgetAction, cellWidth: number, fontScale: number): boolean {
  const minSp = LABEL_SP * fontScale * LABEL_MIN_FIT;
  return labelEm(LABEL[action]) * minSp <= cellWidth - 2 * BUTTON_PAD_X;
}

const validScale = (s: number | undefined) => (typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1);

/**
 * The rows of actions for a widget of `width` × `height` dp (as the launcher reports it) at the
 * user's `fontScale`: the roomiest layout in which every button is at least 48 dp wide and its
 * label fits on one line. Down to two (Log meal, + Water), then Log meal alone, which always shows.
 */
export function quickLogRows(width: number, height: number, fontScale = 1): WidgetAction[][] {
  const scale = validScale(fontScale);
  for (const layout of LAYOUTS) {
    if (layout.minHeight != null && height < layout.minHeight) continue;
    const cell = actionCellSize(width, height, layout.rows);
    if (cell.w < MIN_TARGET_DP) continue;
    if (layout.rows.length > 1 && cell.h < MIN_TARGET_DP) continue;
    if (layout.rows.every((row) => row.every((a) => labelFits(a, cell.w, scale)))) return layout.rows;
  }
  return [['meal']];
}

const LABEL: Record<WidgetAction, string> = {
  meal: widgetCopy['action.meal'],
  weight: widgetCopy['action.weight'],
  water: widgetCopy['action.water'],
  start: widgetCopy['action.start'],
};
const A11Y: Record<WidgetAction, string> = {
  meal: widgetCopy['action.meal.a11y'],
  weight: widgetCopy['action.weight.a11y'],
  water: widgetCopy['action.water.a11y'],
  start: widgetCopy['action.start.a11y'],
};

// Material Symbols shapes (Apache-2.0, as the app's icon font and the launcher shortcuts).
const ICON_PATH: Record<WidgetAction, string> = {
  meal: 'M11,9H9V2H7v7H5V2H3v7c0,2.12 1.66,3.84 3.75,3.97V22h2.5v-9.03C11.34,12.84 13,11.12 13,9V2h-2V9zM16,6v8h2.5v8H21V2C18.24,2 16,4.24 16,6z',
  weight:
    'M19,3H5C3.9,3 3,3.9 3,5v14c0,1.1 0.9,2 2,2h14c1.1,0 2,-0.9 2,-2V5C21,3.9 20.1,3 19,3zM19,19H5V5h14V19zM12,6c-2.36,0 -4.33,1.66 -4.88,3.88l1.95,0.49C9.39,9.03 10.6,8 12,8s2.61,1.03 2.93,2.37l1.95,-0.49C16.33,7.66 14.36,6 12,6z',
  water: 'M12,2c-5.33,4.55 -8,8.48 -8,11.8c0,4.98 3.8,8.2 8,8.2s8,-3.22 8,-8.2C20,10.48 17.33,6.55 12,2z',
  start:
    'M20.57,14.86L22,13.43 20.57,12 17,15.57 8.43,7 12,3.43 10.57,2 9.14,3.43 7.71,2 5.57,4.14 4.14,2.71 2.71,4.14l1.43,1.43L2,7.71l1.43,1.43L2,10.57 3.43,12 7,8.43 15.57,17 12,20.57 13.43,22l1.43,-1.43L16.29,22l2.14,-2.14 1.43,1.43 1.43,-1.43 -1.43,-1.43L22,16.29z',
};

const hex = (c: string) => c as ColorProp;
const icon = (action: WidgetAction, fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${fill}" d="${ICON_PATH[action]}"/></svg>`;

function ActionButton({ action, p, token }: { action: WidgetAction; p: Palette; token: string | null }) {
  return (
    <FlexWidget
      clickAction={WIDGET_CLICK_ACTION}
      clickActionData={token ? { action, token } : { action }}
      accessibilityLabel={A11Y[action]}
      style={{
        // Width 0 plus flex 1: equal shares of the row, whatever the label lengths
        flex: 1,
        width: 0,
        height: 'match_parent',
        margin: GAP,
        paddingHorizontal: BUTTON_PAD_X,
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: hex(p.surface2),
        borderRadius: 14,
      }}
    >
      <SvgWidget svg={icon(action, p.accent)} style={{ width: 22, height: 22 }} />
      <TextWidget
        text={LABEL[action]}
        // One line: the size shrinks to fit (never "+" / "Water")
        maxLines={1}
        truncate="END"
        style={{
          marginTop: 4,
          fontSize: LABEL_SP,
          fontWeight: '600',
          textAlign: 'center',
          color: hex(p.text),
          adjustsFontSizeToFit: true,
        }}
      />
    </FlexWidget>
  );
}

function Frame({ p, children }: { p: Palette; children: unknown }) {
  return (
    <FlexWidget
      style={{
        width: 'match_parent',
        height: 'match_parent',
        padding: PAD,
        flexDirection: 'column',
        backgroundColor: hex(p.surface),
        borderRadius: 24,
      }}
    >
      {children}
    </FlexWidget>
  );
}

export interface QuickLogProps {
  mode: WidgetMode;
  width: number;
  height: number;
  palette: Palette;
  /** The per-install token for the actions' click data; null: the taps open the app untrusted. */
  token: string | null;
  /** The user's font size setting (1 = default); larger text gets fewer, wider buttons. */
  fontScale?: number;
}

export function QuickLogWidget({ mode, width, height, palette: p, token, fontScale = 1 }: QuickLogProps) {
  if (mode !== 'ready') {
    return (
      <Frame p={p}>
        <FlexWidget
          clickAction="OPEN_APP"
          accessibilityLabel={widgetCopy['signedOut.a11y']}
          style={{
            flex: 1,
            width: 'match_parent',
            margin: GAP,
            paddingHorizontal: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: hex(p.surface2),
            borderRadius: 14,
          }}
        >
          <TextWidget
            text={widgetCopy['signedOut.text']}
            maxLines={2}
            truncate="END"
            style={{ fontSize: 14, fontWeight: '600', textAlign: 'center', color: hex(p.text), adjustsFontSizeToFit: true }}
          />
        </FlexWidget>
      </Frame>
    );
  }
  return (
    <Frame p={p}>
      {quickLogRows(width, height, fontScale).map((row) => (
        <FlexWidget key={row.join('-')} style={{ flex: 1, width: 'match_parent', flexDirection: 'row' }}>
          {row.map((action) => (
            <ActionButton key={action} action={action} p={p} token={token} />
          ))}
        </FlexWidget>
      ))}
    </Frame>
  );
}

/**
 * Both themes: the launcher shows the one matching the system's dark or light setting. Each follows
 * the wallpaper colours where the phone has them and they pass AA, else the app palette (#1020).
 */
export function renderQuickLog(args: Omit<QuickLogProps, 'palette'>, palettes: { light: Palette; dark: Palette } = widgetPalettes()) {
  return {
    light: <QuickLogWidget {...args} palette={palettes.light} />,
    dark: <QuickLogWidget {...args} palette={palettes.dark} />,
  };
}
