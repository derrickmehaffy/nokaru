/**
 * #1020: the widgets follow the wallpaper colours (Material You) on Android 12+, with the app
 * palette as the fallback, and never below WCAG AA (the cover screen at the gym, owner feedback).
 *
 * The system tones come from the native module (SystemPalette.kt: four roles per theme). Each theme
 * is checked on its own: the label text on its button at 4.5:1 (AA, normal text), on the frame too,
 * and the icon on its button at 3:1 (AA, non-text). A theme that misses any of them, or isn't
 * there, keeps the app palette for that theme. Read at each draw, so a new wallpaper shows at the
 * widget's next update.
 */
import NokaruWidgetLink, { type PaletteRoles, type SystemPalette } from '../../../modules/nokaru-widget-link';

import { tokens, type Palette } from '@/theme/tokens';

/** WCAG 2.x: normal text, and non-text UI (an icon). */
export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** WCAG relative luminance of a #RRGGBB colour. */
export function luminance(hex: string): number {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}

/** WCAG contrast ratio of two #RRGGBB colours (1–21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Whether a theme's four roles are all colours and meet AA where the widget draws them. */
export function meetsAA(r: PaletteRoles): boolean {
  if (![r.surface, r.surface2, r.accent, r.text].every((c) => HEX.test(c))) return false;
  return contrast(r.text, r.surface2) >= AA_TEXT && contrast(r.text, r.surface) >= AA_TEXT && contrast(r.accent, r.surface2) >= AA_NON_TEXT;
}

/**
 * One theme: the system's roles over the app palette when they pass, else the app palette. With the
 * system's, `muted` (the left-today widget's small label, on the frame) is the system's text too:
 * the app's muted grey was never checked against a wallpaper's frame (#1022).
 */
const themed = (app: Palette, sys: PaletteRoles | undefined): Palette =>
  sys && meetsAA(sys) ? { ...app, surface: sys.surface, surface2: sys.surface2, accent: sys.accent, text: sys.text, muted: sys.text } : app;

/** The widgets' light and dark palettes from `sys` (the system's, or null), each checked on its own. */
export function widgetPalettesFrom(sys: SystemPalette | null | undefined): { light: Palette; dark: Palette } {
  return { light: themed(tokens.light, sys?.light), dark: themed(tokens.dark, sys?.dark) };
}

/** The widgets' palettes now: the wallpaper's where the phone has them and they pass AA. */
export function widgetPalettes(): { light: Palette; dark: Palette } {
  let sys: SystemPalette | null = null;
  try {
    sys = NokaruWidgetLink?.systemPalette?.() ?? null;
  } catch {
    sys = null;
  }
  return widgetPalettesFrom(sys);
}
