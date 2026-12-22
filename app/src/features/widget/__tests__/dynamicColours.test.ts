/**
 * #1020: the widgets follow the wallpaper colours on Android 12+, never below WCAG AA (the cover
 * screen at the gym): label text 4.5:1 on its button and on the frame, the icon 3:1 on its button.
 * A theme that misses any of them keeps the app palette. Synthetic tonal palettes.
 */
import { tokens } from '@/theme/tokens';

import { AA_NON_TEXT, AA_TEXT, contrast, meetsAA, widgetPalettes, widgetPalettesFrom } from '../dynamicColours';

const mockSystem: { palette: unknown } = { palette: null };
jest.mock('../../../../modules/nokaru-widget-link', () => ({ __esModule: true, default: { systemPalette: () => mockSystem.palette } }));

const rolesOf = (p: typeof tokens.light) => ({ surface: p.surface, surface2: p.surface2, accent: p.accent, text: p.text });
// Tones like Android 12's from a blue wallpaper (neutral1 50/900, accent2 100, neutral2 800, accent1 600/200)
const BLUE = {
  light: { surface: '#FDFBFF', surface2: '#DAE2F9', accent: '#3D5BA9', text: '#1A1B1F' },
  dark: { surface: '#1A1B1F', surface2: '#45464F', accent: '#B2C5FF', text: '#F2F0F4' },
};

describe('contrast (WCAG 2.x)', () => {
  it('black on white is 21:1, a colour on itself 1:1, and #777 on white just under AA', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#336699', '#336699')).toBeCloseTo(1, 5);
    expect(contrast('#777777', '#FFFFFF')).toBeLessThan(AA_TEXT);
    expect(contrast('#767676', '#FFFFFF')).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('the fallback: the app palette', () => {
  it('both themes meet AA where the widget draws them, so the fallback is always safe', () => {
    for (const p of [tokens.light, tokens.dark]) {
      const r = rolesOf(p);
      expect(contrast(r.text, r.surface2)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(r.text, r.surface)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(r.accent, r.surface2)).toBeGreaterThanOrEqual(AA_NON_TEXT);
      expect(meetsAA(r)).toBe(true);
      // The left-today widget's small label on its frame (#1022)
      expect(contrast(p.muted, p.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
});

describe('the wallpaper colours', () => {
  it('used for each theme that passes AA', () => {
    const p = widgetPalettesFrom(BLUE);
    expect(rolesOf(p.light)).toEqual(BLUE.light);
    expect(rolesOf(p.dark)).toEqual(BLUE.dark);
    // The rest of the palette is the app's, but for muted: the left-today widget's small label is
    // the system's text, AA-checked on the frame, never the app's grey on a wallpaper colour (#1022)
    expect(p.light.bg).toBe(tokens.light.bg);
    expect(p.light.muted).toBe(BLUE.light.text);
    expect(contrast(p.dark.muted, p.dark.surface)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('a theme that misses AA keeps the app palette, on its own: the other still follows', () => {
    const pale = { ...BLUE, light: { ...BLUE.light, text: '#B0B0B0' } };
    const p = widgetPalettesFrom(pale);
    expect(p.light).toEqual(tokens.light);
    expect(rolesOf(p.dark)).toEqual(BLUE.dark);
    const dimIcon = { ...BLUE, dark: { ...BLUE.dark, accent: '#5A5B63' } };
    expect(widgetPalettesFrom(dimIcon).dark).toEqual(tokens.dark);
  });

  it('none (below Android 12), malformed, or the module missing: the app palette', () => {
    expect(widgetPalettesFrom(null)).toEqual({ light: tokens.light, dark: tokens.dark });
    expect(widgetPalettesFrom({ light: { ...BLUE.light, text: 'red' }, dark: BLUE.dark }).light).toEqual(tokens.light);
    mockSystem.palette = null;
    expect(widgetPalettes()).toEqual({ light: tokens.light, dark: tokens.dark });
    mockSystem.palette = BLUE;
    expect(rolesOf(widgetPalettes().dark)).toEqual(BLUE.dark);
  });
});
