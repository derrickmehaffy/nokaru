/**
 * The muscle figure: a front and a back view side by side, our groups shaded (primary solid,
 * secondary light). P5, suggested-libraries.md §2 and its "Decided" block (option M1).
 *
 * The ONLY file that imports react-native-body-highlighter (eslint.config.js refuses it anywhere
 * else), so the drawing can be swapped for our own (M3) here without touching any screen.
 *
 * - **Size:** 64 dp wide per view (the library's 1:2 box, so 64 × 128), 128 × 128 dp for the pair.
 * - **Colours** (`bodyFigureColors`; accessible-charts.md, checked by bodyFigure.test.tsx): the shape is
 *   the outline, at least 3:1 on the card; unshaded muscles are a quiet tone close to the card; the
 *   secondary fill is at least 3:1 against unshaded (by lightness, not hue alone: QA 1 and the PM on
 *   #592), and secondary and primary are each at least 3:1 on the card, primary the stronger.
 * - **Screen readers:** hidden. The library labels its views with code strings ("male-body-front");
 *   the muscle list beside the figure carries the meaning.
 */
import Body, { type ExtendedBodyPart, type Slug } from 'react-native-body-highlighter';
import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import type { Scheme } from '@/theme/ThemeProvider';
import type { Palette } from '@/theme/tokens';
import type { BodyFigureBody } from './bodyFigureSetting';
import type { CountedMuscleGroup } from './sessionMuscles';

export type FigureView = 'front' | 'back';

/** One view's width in dp; the library's box is 200 × 400 at scale 1. */
export const VIEW_WIDTH = 64;
const SCALE = VIEW_WIDTH / 200;

/**
 * Our groups → the library's slugs, per view. It has one `deltoids` slug, so the front and rear
 * shoulders shade it on their own view only, and the side shoulders (the middle head, seen from
 * both sides) shade it on both. Calves and forearms show on both views; the lower back on the back. Back is `upper-back` (lats and mid-back) without
 * `trapezius`: the library's trapezius runs up the neck (and shows on the front view as the neck
 * slope), which none of our pulls or rows target, so shading it would claim more than the mapping says.
 */
export const GROUP_SLUGS: Record<CountedMuscleGroup, Record<FigureView, readonly Slug[]>> = {
  chest: { front: ['chest'], back: [] },
  front_shoulders: { front: ['deltoids'], back: [] },
  rear_shoulders: { front: [], back: ['deltoids'] },
  side_shoulders: { front: ['deltoids'], back: ['deltoids'] },
  back: { front: [], back: ['upper-back'] },
  lower_back: { front: [], back: ['lower-back'] },
  biceps: { front: ['biceps'], back: [] },
  triceps: { front: ['triceps'], back: ['triceps'] },
  forearms: { front: ['forearm'], back: ['forearm'] },
  quads: { front: ['quadriceps'], back: [] },
  glutes: { front: [], back: ['gluteal'] },
  hamstrings: { front: [], back: ['hamstring'] },
  inner_thighs: { front: ['adductors'], back: ['adductors'] },
  calves: { front: ['calves'], back: ['calves'] },
};

/** The intensities the library's `colors` index: secondary = 1, primary = 2. */
export const SECONDARY = 1;
export const PRIMARY = 2;

/** One view's shaded parts: a slug any primary group shades is primary, else secondary. */
export function figureData(view: FigureView, primary: readonly CountedMuscleGroup[], secondary: readonly CountedMuscleGroup[]): ExtendedBodyPart[] {
  const intensity = new Map<Slug, number>();
  for (const g of secondary) for (const slug of GROUP_SLUGS[g][view]) intensity.set(slug, SECONDARY);
  for (const g of primary) for (const slug of GROUP_SLUGS[g][view]) intensity.set(slug, PRIMARY);
  return [...intensity].map(([slug, i]) => ({ slug, intensity: i }));
}

/**
 * Every part the library draws, but the hair (hidden). Each of its parts carries its own grey
 * (`#3f3f3f`, `#454545`, `#bebebe`…), which wins over `defaultFill`, so the figure paints every
 * unshaded part with the theme's colour itself (`withUnshaded`): no library colour reaches the screen.
 */
export const DRAWN_SLUGS: readonly Slug[] = [
  'abs', 'adductors', 'ankles', 'biceps', 'calves', 'chest', 'deltoids', 'feet', 'forearm', 'gluteal', 'hamstring',
  'hands', 'head', 'knees', 'lower-back', 'neck', 'obliques', 'quadriceps', 'tibialis', 'trapezius', 'triceps', 'upper-back',
];

/** One view's data for the library: the shaded parts, then every other part in the unshaded colour. */
export function withUnshaded(shaded: ExtendedBodyPart[], unshaded: string): ExtendedBodyPart[] {
  const done = new Set(shaded.map((p) => p.slug));
  return [...shaded, ...DRAWN_SLUGS.filter((slug) => !done.has(slug)).map((slug) => ({ slug, color: unshaded }))];
}

/**
 * The light theme's primary fill: a deeper teal than `accent`, so primary stands apart from the
 * secondary `seg2` (2.98:1) as secondary does from unshaded. Light only; dark uses `accent`.
 */
export const LIGHT_FIGURE_PRIMARY = '#043A31';

/**
 * The figure's colours (#592 follow-up). Three steps can't all be 3:1 apart and 3:1 off a white card,
 * so the outline carries the body's shape instead of the unshaded fill:
 * - **outline** `inputBorder` (3:1 on the card in both themes);
 * - **unshaded** `surfaceHi`, a quiet tone just off the card;
 * - **secondary** dark `seg4`, light `seg2`: at least 3:1 against unshaded and on the card;
 * - **primary** dark `accent`, light `LIGHT_FIGURE_PRIMARY`: the strongest, at least 3:1 on the card.
 */
export function bodyFigureColors(t: Palette, scheme: Scheme) {
  return {
    unshaded: t.surfaceHi,
    secondary: scheme === 'dark' ? t.seg4 : t.seg2,
    primary: scheme === 'dark' ? t.accent : LIGHT_FIGURE_PRIMARY,
    border: t.inputBorder,
  };
}

export function BodyFigure({
  primary,
  secondary,
  body,
  testID = 'body-figure',
}: {
  primary: readonly CountedMuscleGroup[];
  secondary: readonly CountedMuscleGroup[];
  body: BodyFigureBody;
  testID?: string;
}) {
  const { t, scheme } = useTheme();
  const c = bodyFigureColors(t, scheme);
  return (
    <View
      testID={testID}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ flexDirection: 'row', width: VIEW_WIDTH * 2 }}
    >
      {(['front', 'back'] as const).map((view) => (
        <View key={view} testID={`${testID}-${view}`} style={{ width: VIEW_WIDTH }}>
          <Body
            side={view}
            gender={body}
            scale={SCALE}
            data={withUnshaded(figureData(view, primary, secondary), c.unshaded)}
            colors={[c.secondary, c.primary]}
            defaultFill={c.unshaded}
            border={c.border}
            hiddenParts={['hair']}
          />
        </View>
      ))}
    </View>
  );
}
