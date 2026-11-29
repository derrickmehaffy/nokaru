import type { TextStyle } from 'react-native';

// Font family names registered by useFonts in the root layout.
export const fonts = {
  numeral500: 'SpaceGrotesk_500Medium',
  numeral600: 'SpaceGrotesk_600SemiBold',
  numeral700: 'SpaceGrotesk_700Bold',
  body400: 'Inter_400Regular',
  body500: 'Inter_500Medium',
  body600: 'Inter_600SemiBold',
} as const;

const numeral = (fontSize: number, fontFamily: string, lineHeight: number): TextStyle => ({
  fontFamily,
  fontSize,
  lineHeight,
  fontVariant: ['tabular-nums'],
});

// Scale: 88 / 56 / 40 / 26 / 18 / 15 / 13 / 12 (12 is the minimum).
export const type = {
  displayXL: numeral(88, fonts.numeral700, 96),
  display: numeral(56, fonts.numeral700, 62),
  hero: numeral(40, fonts.numeral600, 46),
  headline: numeral(26, fonts.numeral600, 32),
  title: { fontFamily: fonts.body600, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fonts.body400, fontSize: 15, lineHeight: 22 },
  label: { fontFamily: fonts.body500, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: fonts.body400, fontSize: 12, lineHeight: 16 },
  // Section label: uppercase Label, +0.06em tracking. Callers uppercase the text.
  sectionLabel: {
    fontFamily: fonts.body600,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 13 * 0.06,
    textTransform: 'uppercase',
  },
} satisfies Record<string, TextStyle>;

// Nav labels: Caption size, always Inter SemiBold (no fontWeight, so no synthetic bold).
export const navLabel = {
  fontFamily: fonts.body600,
  fontSize: 12,
  lineHeight: 16,
} satisfies TextStyle;

export const { displayXL, display, hero, headline, title, body, label, caption, sectionLabel } = type;
