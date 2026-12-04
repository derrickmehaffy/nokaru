/**
 * The muscle figure: a front and a back view side by side, our groups shaded (primary solid,
 * secondary light). P5, suggested-libraries.md §2 and its "Decided" block (option M1).
 *
 * The ONLY file that imports react-native-body-highlighter (eslint.config.js refuses it anywhere
 * else), so the drawing can be swapped for our own (M3) here without touching any screen.
 *
 * - **Size:** 64 dp wide per view (the library's 1:2 box, so 64 × 128), 128 × 128 dp for the pair.
 * - **Colours:** theme tokens only, in both themes (`bodyFigureColors`): each fill is at least 3:1
 *   against the card's surface (accessible-charts.md; checked by bodyFigure.test.tsx).
 * - **Screen readers:** hidden. The library labels its views with code strings ("male-body-front");
 *   the muscle list beside the figure carries the meaning.
 */
import Body, { type ExtendedBodyPart, type Slug } from 'react-native-body-highlighter';
import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import type { Palette } from '@/theme/tokens';
import type { BodyFigureBody } from './bodyFigureSetting';
import type { CountedMuscleGroup } from './sessionMuscles';

export type FigureView = 'front' | 'back';

/** One view's width in dp; the library's box is 200 × 400 at scale 1. */
export const VIEW_WIDTH = 64;
const SCALE = VIEW_WIDTH / 200;

/**
 * Our groups → the library's slugs, per view. It has one `deltoids` slug, so the front and rear
 * shoulders shade it on their own view only. Back is `upper-back` (lats and mid-back) without
 * `trapezius`: the library's trapezius runs up the neck (and shows on the front view as the neck
 * slope), which none of our pulls or rows target, so shading it would claim more than the mapping says.
 */
export const GROUP_SLUGS: Record<CountedMuscleGroup, Record<FigureView, readonly Slug[]>> = {
  chest: { front: ['chest'], back: [] },
  front_shoulders: { front: ['deltoids'], back: [] },
  rear_shoulders: { front: [], back: ['deltoids'] },
  back: { front: [], back: ['upper-back'] },
  biceps: { front: ['biceps'], back: [] },
  triceps: { front: ['triceps'], back: ['triceps'] },
  quads: { front: ['quadriceps'], back: [] },
  glutes: { front: [], back: ['gluteal'] },
  hamstrings: { front: [], back: ['hamstring'] },
  inner_thighs: { front: ['adductors'], back: ['adductors'] },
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
 * The figure's colours from the theme: unshaded muscles `inputBorder` (built to be 3:1 on every
 * surface), secondary `seg3`, primary `accent`, the outline `border` (decorative; the fills carry
 * the shape). The gaps between muscles are the card showing through.
 */
export function bodyFigureColors(t: Palette) {
  return { unshaded: t.inputBorder, secondary: t.seg3, primary: t.accent, border: t.border };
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
  const { t } = useTheme();
  const c = bodyFigureColors(t);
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
