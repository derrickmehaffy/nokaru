'use no memo';
/**
 * The "Nokaru: left today" widget (#951): one number the user picked when placing it, protein left
 * or calories left, from the app's snapshot (leftToday.ts). Plain functions only, as the library
 * requires (no hooks; React Compiler off). A tap opens the app on Today.
 *
 * - **A number** only when signed in, the snapshot is for today, the eating-disorder setting is
 *   off, and a choice was made at placement. Otherwise one calm "Open Nokaru" line and no number.
 * - **Target met:** "Done for today", never a negative number or "over" (PM, 2026-12-19).
 * - Dark and light (the launcher picks by the system's setting), each in the wallpaper colours where
 *   the phone has them and they pass AA, else the app palette (#1020, dynamicColours.ts).
 */
import { FlexWidget, TextWidget, type ColorProp } from 'react-native-android-widget';

import type { Palette } from '@/theme/tokens';

import { widgetPalettes } from './dynamicColours';
import { leftCopy } from './leftCopy';
import type { LeftChoice } from './leftToday';

export const LEFT_TODAY_WIDGET = 'LeftToday';

const hex = (c: string) => c as ColorProp;
const groupThousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** What the widget shows: a number left, done, or nothing to show. */
export type LeftView = { kind: 'number'; choice: LeftChoice; n: number } | { kind: 'done'; choice: LeftChoice } | { kind: 'open' };

export function leftView(a: { ready: boolean; hidden: boolean; choice: LeftChoice | null; left: { proteinLeftG: number; kcalLeft: number } | null }): LeftView {
  if (!a.ready || a.hidden || !a.choice || !a.left) return { kind: 'open' };
  const n = a.choice === 'protein' ? a.left.proteinLeftG : a.left.kcalLeft;
  return n > 0 ? { kind: 'number', choice: a.choice, n } : { kind: 'done', choice: a.choice };
}

/** The words a screen reader says for the widget, and the lines drawn. */
export function leftLines(v: LeftView): { big: string; small: string; a11y: string } {
  if (v.kind === 'open') return { big: '', small: leftCopy.open, a11y: leftCopy.open };
  const what = v.choice === 'protein' ? leftCopy.protein : leftCopy.kcal;
  if (v.kind === 'done') return { big: '', small: `${what}: ${leftCopy.done}`, a11y: `${what}: ${leftCopy.done}. ${leftCopy.tap}` };
  const big = v.choice === 'protein' ? `${groupThousands(v.n)} g` : groupThousands(v.n);
  const small = v.choice === 'protein' ? leftCopy.proteinLeft : leftCopy.kcalLeft;
  return { big, small, a11y: `${big} ${small}. ${leftCopy.tap}` };
}

export function LeftTodayWidget({ view, palette: p }: { view: LeftView; palette: Palette }) {
  const lines = leftLines(view);
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      accessibilityLabel={lines.a11y}
      style={{
        width: 'match_parent',
        height: 'match_parent',
        padding: 10,
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: hex(p.surface),
        borderRadius: 24,
      }}
    >
      {lines.big ? (
        <TextWidget text={lines.big} maxLines={1} style={{ fontSize: 30, fontWeight: '700', textAlign: 'center', color: hex(p.text), adjustsFontSizeToFit: true }} />
      ) : null}
      <TextWidget
        text={lines.small}
        maxLines={2}
        truncate="END"
        style={{ marginTop: lines.big ? 2 : 0, fontSize: lines.big ? 12 : 14, fontWeight: '600', textAlign: 'center', color: hex(lines.big ? p.muted : p.text), adjustsFontSizeToFit: true }}
      />
    </FlexWidget>
  );
}

export function renderLeftToday(view: LeftView, palettes: { light: Palette; dark: Palette } = widgetPalettes()) {
  return {
    light: <LeftTodayWidget view={view} palette={palettes.light} />,
    dark: <LeftTodayWidget view={view} palette={palettes.dark} />,
  };
}
