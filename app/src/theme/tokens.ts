export interface Palette {
  bg: string;
  surface: string;
  surface2: string;
  surfaceHi: string;
  border: string;
  /** Edges of inputs and fields: at least 3:1 against bg, surface, surface2 and surfaceHi (WCAG 1.4.11). */
  inputBorder: string;
  track: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  protein: string;
  steps: string;
  stepsDim: string;
  gold: string;
  gymBg: string;
  seg1: string;
  seg2: string;
  seg3: string;
  seg4: string;
}

// Spec section 15 plus the mockup extras (accentSoft, gymBg light, seg1-seg4).
export const tokens: { dark: Palette; light: Palette } = {
  dark: {
    bg: '#0A0E0D',
    surface: '#131917',
    surface2: '#1B2320',
    surfaceHi: '#22302A',
    border: '#2C3833',
    inputBorder: '#6C7A73',
    track: '#2A3531',
    text: '#EDF2EF',
    muted: '#9DABA4',
    accent: '#4CE0BE',
    accentSoft: 'rgba(76,224,190,0.40)',
    onAccent: '#03201A',
    protein: '#FF9E5E',
    steps: '#7DA7FF',
    stepsDim: '#4A6BA8',
    gold: '#F0C35A',
    gymBg: '#000000',
    seg1: '#4CE0BE',
    seg2: '#3FC4A6',
    seg3: '#33A88E',
    seg4: '#2A8C77',
  },
  light: {
    bg: '#F3F5F1',
    surface: '#FFFFFF',
    surface2: '#EBEFEA',
    surfaceHi: '#E2EBE5',
    border: '#CFD6D0',
    inputBorder: '#7D8681',
    track: '#DCE3DD',
    text: '#131816',
    muted: '#4F5954',
    accent: '#0A7563',
    accentSoft: 'rgba(10,117,99,0.40)',
    onAccent: '#FFFFFF',
    protein: '#B2470E',
    steps: '#2950C4',
    stepsDim: '#7089D2',
    gold: '#8A5F00',
    gymBg: '#F3F5F1',
    seg1: '#0A7563',
    seg2: '#178A75',
    seg3: '#2A9E88',
    seg4: '#46B29C',
  },
};

// The only four radii in the design.
export const radii = { sm: 8, md: 14, lg: 24, full: 999 } as const;
