/**
 * The muscle figure wrapper (BodyFigure.tsx, P5; suggested-libraries.md §2): our groups → the
 * library's slugs per view, colours from the theme in both themes (each at least 3:1 on the card),
 * hidden from screen readers, and the one-wrapper import rule. Renders the real library on the
 * react-native-svg jest setup (no mock).
 */
import path from 'node:path';
import fs from 'node:fs';
import { render, screen } from '@testing-library/react-native';
import { MUSCLE_GROUPS } from '@nokaru/shared';

import { useSettings } from '@/state/settings';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens, type Palette } from '@/theme/tokens';
import pkg from '../../../../package.json';
import NOTICES from '../../../../THIRD_PARTY_NOTICES.md';
import { BodyFigure, bodyFigureColors, figureData, GROUP_SLUGS, LIGHT_FIGURE_PRIMARY, PRIMARY, SECONDARY, VIEW_WIDTH } from '../BodyFigure';
import type { CountedMuscleGroup } from '../sessionMuscles';

type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };

/** An rgb hex from a colour as react-native-svg hands it to the native view (a processed ARGB number, or the string). */
function hexOf(fill: unknown): string | null {
  const v = fill && typeof fill === 'object' && 'payload' in fill ? (fill as { payload: unknown }).payload : fill;
  if (typeof v === 'number') return `#${(v >>> 0).toString(16).padStart(8, '0').slice(2)}`.toUpperCase();
  if (typeof v === 'string') return v.toUpperCase();
  return null;
}

/** Every drawn muscle path under a node: its slug (the path's name) and fill. */
function paths(node: Json | string | null, out: { slug: string; fill: string | null }[] = []) {
  if (!node || typeof node === 'string') return out;
  if (typeof node.props.d === 'string' && typeof node.props.name === 'string') out.push({ slug: node.props.name, fill: hexOf(node.props.fill) });
  for (const c of node.children ?? []) paths(c, out);
  return out;
}

/** slug → the fills it was drawn with, in one view. */
function fillsOf(testID: string): Map<string, Set<string | null>> {
  const tree = screen.toJSON() as Json | Json[];
  const find = (n: Json | string): Json | null => {
    if (typeof n === 'string') return null;
    if (n.props.testID === testID) return n;
    for (const c of n.children ?? []) {
      const f = find(c);
      if (f) return f;
    }
    return null;
  };
  const root = (Array.isArray(tree) ? tree : [tree]).map(find).find(Boolean)!;
  const m = new Map<string, Set<string | null>>();
  for (const p of paths(root)) m.set(p.slug, (m.get(p.slug) ?? new Set()).add(p.fill));
  return m;
}

async function draw(primary: CountedMuscleGroup[], secondary: CountedMuscleGroup[], scheme: 'dark' | 'light' = 'dark', body: 'male' | 'female' = 'male') {
  useSettings.setState({ themePreference: scheme });
  await render(
    <ThemeProvider>
      <BodyFigure primary={primary} secondary={secondary} body={body} />
    </ThemeProvider>,
  );
}

afterEach(() => useSettings.setState({ themePreference: 'dark' }));

describe('group → slug and view', () => {
  it('maps every counted group, and front and rear shoulders shade deltoids on their own view only', () => {
    expect(Object.keys(GROUP_SLUGS).sort()).toEqual(MUSCLE_GROUPS.filter((g) => g !== 'core').sort());
    expect(figureData('front', ['front_shoulders'], [])).toEqual([{ slug: 'deltoids', intensity: PRIMARY }]);
    expect(figureData('back', ['front_shoulders'], [])).toEqual([]);
    // The four groups added with the lift catalogue: the side shoulders shade the deltoid on both
    // views; calves and forearms show front and back; the lower back on the back only
    expect(figureData('front', ['side_shoulders'], [])).toEqual([{ slug: 'deltoids', intensity: PRIMARY }]);
    expect(figureData('back', ['side_shoulders'], [])).toEqual([{ slug: 'deltoids', intensity: PRIMARY }]);
    expect(figureData('front', ['calves', 'forearms'], [])).toEqual([
      { slug: 'calves', intensity: PRIMARY },
      { slug: 'forearm', intensity: PRIMARY },
    ]);
    expect(figureData('back', [], ['calves', 'forearms', 'lower_back'])).toEqual([
      { slug: 'calves', intensity: SECONDARY },
      { slug: 'forearm', intensity: SECONDARY },
      { slug: 'lower-back', intensity: SECONDARY },
    ]);
    expect(figureData('front', ['lower_back'], [])).toEqual([]);
    // A side-shoulder primary with a rear-shoulder secondary: primary wins on the back view too
    expect(figureData('back', ['side_shoulders'], ['rear_shoulders'])).toEqual([{ slug: 'deltoids', intensity: PRIMARY }]);
    // A front-shoulder primary with a side-shoulder secondary: the shared deltoid stays primary
    expect(figureData('front', ['front_shoulders'], ['side_shoulders'])).toEqual([{ slug: 'deltoids', intensity: PRIMARY }]);
    expect(figureData('back', ['rear_shoulders'], [])).toEqual([{ slug: 'deltoids', intensity: PRIMARY }]);
    expect(figureData('front', ['rear_shoulders'], [])).toEqual([]);
    // Back is upper-back, never trapezius; inner thighs and triceps on both views
    expect(figureData('back', ['back'], [])).toEqual([{ slug: 'upper-back', intensity: PRIMARY }]);
    expect(figureData('front', ['back'], [])).toEqual([]);
    expect(figureData('front', [], ['inner_thighs', 'triceps'])).toEqual([
      { slug: 'adductors', intensity: SECONDARY },
      { slug: 'triceps', intensity: SECONDARY },
    ]);
    expect(figureData('back', [], ['inner_thighs', 'triceps', 'glutes', 'hamstrings'])).toEqual([
      { slug: 'adductors', intensity: SECONDARY },
      { slug: 'triceps', intensity: SECONDARY },
      { slug: 'gluteal', intensity: SECONDARY },
      { slug: 'hamstring', intensity: SECONDARY },
    ]);
    expect(figureData('front', ['chest', 'biceps', 'quads'], [])).toEqual([
      { slug: 'chest', intensity: PRIMARY },
      { slug: 'biceps', intensity: PRIMARY },
      { slug: 'quadriceps', intensity: PRIMARY },
    ]);
  });

  it('a slug shared by a primary and a secondary group is primary', () => {
    expect(figureData('front', ['triceps'], ['triceps'])).toEqual([{ slug: 'triceps', intensity: PRIMARY }]);
  });
});

describe('drawn with the real library', () => {
  it('draws front and back at 64 dp each, primary solid, secondary light, the rest unshaded, with no hair', async () => {
    await draw(['back', 'front_shoulders'], ['rear_shoulders', 'biceps']);
    const c = bodyFigureColors(tokens.dark, 'dark');
    for (const view of ['front', 'back']) {
      const box = screen.getByTestId(`body-figure-${view}`, { includeHiddenElements: true });
      expect(box.props.style).toMatchObject({ width: VIEW_WIDTH });
    }
    expect(VIEW_WIDTH).toBe(64);
    const front = fillsOf('body-figure-front');
    const back = fillsOf('body-figure-back');
    expect(front.get('deltoids')).toEqual(new Set([c.primary]));
    expect(front.get('biceps')).toEqual(new Set([c.secondary]));
    expect(front.get('chest')).toEqual(new Set([c.unshaded]));
    expect(back.get('deltoids')).toEqual(new Set([c.secondary]));
    expect(back.get('upper-back')).toEqual(new Set([c.primary]));
    expect(back.get('trapezius')).toEqual(new Set([c.unshaded]));
    expect(back.get('gluteal')).toEqual(new Set([c.unshaded]));
    expect(front.has('hair')).toBe(false);
    expect(back.has('hair')).toBe(false);
  });

  it('takes every colour from the light theme too', async () => {
    await draw(['chest'], ['triceps'], 'light');
    const c = bodyFigureColors(tokens.light, 'light');
    expect(c).toEqual({ unshaded: tokens.light.surfaceHi, secondary: tokens.light.seg2, primary: LIGHT_FIGURE_PRIMARY, border: tokens.light.inputBorder });
    const front = fillsOf('body-figure-front');
    expect(front.get('chest')).toEqual(new Set([c.primary]));
    expect(front.get('triceps')).toEqual(new Set([c.secondary]));
    expect(front.get('quadriceps')).toEqual(new Set([c.unshaded]));
    // No colour outside the theme reaches a muscle
    const all = new Set([...front.values(), ...fillsOf('body-figure-back').values()].flatMap((s) => [...s]));
    for (const f of all) expect([c.primary, c.secondary, c.unshaded]).toContain(f);
  });

  it('draws the female body when asked', async () => {
    await draw(['glutes'], [], 'dark', 'female');
    expect(fillsOf('body-figure-back').get('gluteal')).toEqual(new Set([tokens.dark.accent]));
  });

  it('is hidden from screen readers: the list beside it speaks', async () => {
    await draw(['back'], []);
    const fig = screen.getByTestId('body-figure', { includeHiddenElements: true });
    expect(fig.props.accessible).toBe(false);
    expect(fig.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(fig.props.accessibilityElementsHidden).toBe(true);
    // The library's code-string labels ("male-body-front") never reach TalkBack
    expect(screen.queryByLabelText(/body-(front|back)/)).toBeNull();
  });
});

describe('contrast (accessible-charts.md; QA 1 and the PM on #592), in both themes', () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it('the ratio helper matches known values', () => {
    expect(ratio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(ratio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
  });

  it.each(['dark', 'light'] as const)('%s: the outline, secondary and primary are 3:1 on the card; secondary is 3:1 against unshaded; primary is the strongest', (scheme) => {
    const t: Palette = tokens[scheme];
    const c = bodyFigureColors(t, scheme);
    for (const fill of [c.primary, c.secondary, c.unshaded, c.border]) expect(fill).toMatch(/^#[0-9A-F]{6}$/i);
    // The body's shape: the outline
    expect([scheme, 'outline/card', ratio(c.border, t.surface) >= 3]).toEqual([scheme, 'outline/card', true]);
    // Secondary apart from unshaded by lightness, not hue alone (it was 1.13:1 in light)
    expect([scheme, 'secondary/unshaded', ratio(c.secondary, c.unshaded) >= 3]).toEqual([scheme, 'secondary/unshaded', true]);
    expect([scheme, 'secondary/card', ratio(c.secondary, t.surface) >= 3]).toEqual([scheme, 'secondary/card', true]);
    expect([scheme, 'primary/card', ratio(c.primary, t.surface) >= 3]).toEqual([scheme, 'primary/card', true]);
    // Primary stands further from unshaded than secondary does, and apart from secondary
    expect(ratio(c.primary, c.unshaded)).toBeGreaterThan(ratio(c.secondary, c.unshaded));
    expect(ratio(c.primary, c.secondary)).toBeGreaterThanOrEqual(2.4);
  });
});

describe('the one-wrapper rule (Security, M1)', () => {
  it('is pinned to exactly 3.2.0 and credited on the licences screen', () => {
    expect((pkg.dependencies as Record<string, string>)['react-native-body-highlighter']).toBe('3.2.0');
    expect(NOTICES).toMatch(/react-native-body-highlighter 3\.2\.0.*MIT License/);
    expect(NOTICES).toContain('Copyright (c) 2022 ELABBASSI Hicham');
    expect(NOTICES).toContain('Permission is hereby granted, free of charge');
  });

  it('no source file but BodyFigure.tsx names the library (imports, requires or mocks)', () => {
    const SRC = path.resolve(__dirname, '../../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(t|j)sx?$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('react-native-body-highlighter')) hits.push(path.relative(SRC, p));
      }
    };
    walk(SRC);
    expect(hits.filter((h) => !h.includes('__tests__')).sort()).toEqual(['features/gym/BodyFigure.tsx']);
  });
});
