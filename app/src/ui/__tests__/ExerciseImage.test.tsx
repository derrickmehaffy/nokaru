import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { EXERCISE_LIBRARY } from '@nokaru/shared';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { exerciseFrames, imageSourceFor, setImageSourcesForTests } from '@/features/gym/images';
import { useSettings } from '@/state/settings';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { radii, tokens } from '@/theme/tokens';
import { CARD_MAX_HEIGHT, DRAWING_BG, ExerciseImage, THUMB_SIZE } from '@/ui/ExerciseImage';
import { DRAWINGS } from '@/features/gym/drawings';

type Kind = 'strength' | 'cardio' | 'accessory';

/** An imageId with no drawing (the Everkinetic set has none for it): the placeholder. */
const NO_DRAWING = 'box-squat-bw';
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

async function renderImage(p: Partial<Parameters<typeof ExerciseImage>[0]> = {}) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <ExerciseImage imageId={NO_DRAWING} name="Leg press" testID="img" {...p} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return screen.getByTestId('img', H);
}

// Decorative images are hidden from screen readers, so queries must include hidden elements.
const H = { includeHiddenElements: true } as const;

const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;

/** Every imageId in the shared library, with the kind of section it sits in. */
function libraryImageIds(): { imageId: string; kind: Kind }[] {
  const out: { imageId: string; kind: Kind }[] = [];
  const walk = (node: unknown, kind: Kind, depth: number) => {
    if (depth > 20) throw new Error('library nesting deeper than expected');
    if (Array.isArray(node)) node.forEach((n) => walk(n, kind, depth + 1));
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'imageId' && typeof v === 'string') out.push({ imageId: v, kind });
        else walk(v, kind, depth + 1);
      }
    }
  };
  walk(EXERCISE_LIBRARY.exercises, 'strength', 0);
  walk(EXERCISE_LIBRARY.cardio, 'cardio', 0);
  walk(EXERCISE_LIBRARY.accessory, 'accessory', 0);
  return out;
}

describe('ExerciseImage', () => {
  afterEach(() => {
    setImageSourcesForTests(null);
    useSettings.setState({ themePreference: 'dark' });
  });

  it('renders the placeholder when no image is bundled for the imageId', async () => {
    expect(imageSourceFor(NO_DRAWING)).toBeNull();
    await renderImage();
    expect(screen.getByTestId('img-placeholder', H)).toBeTruthy();
    expect(screen.queryByTestId('img-source', H)).toBeNull();
    // An icon only: no words in the placeholder.
    expect(screen.getByText('fitness_center', H)).toBeTruthy();
    expect(screen.queryByText('Leg press', H)).toBeNull();
  });

  it.each(['dark', 'light'] as const)(
    'placeholder uses the surfaceHi background and the accent icon in dark and light (%s)',
    async (scheme) => {
      useSettings.setState({ themePreference: scheme });
      const root = await renderImage();
      const style = flat(root.props.style);
      expect(style.backgroundColor).toBe(tokens[scheme].surfaceHi);
      expect(style.borderRadius).toBe(radii.md);
      expect(style.borderWidth ?? 0).toBe(0);
      expect(flat(screen.getByText('fitness_center', H).props.style).color).toBe(tokens[scheme].accent);
    },
  );

  it.each([
    ['strength', 'fitness_center'],
    ['cardio', 'directions_walk'],
    ['accessory', 'self_improvement'],
  ] as const)('placeholder icon for %s is %s', async (kind, icon) => {
    await renderImage({ kind });
    expect(screen.getByText(icon, H)).toBeTruthy();
  });

  it('placeholder is hidden from screen readers when the name is shown beside it', async () => {
    const root = await renderImage();
    expect(root.props.accessible).toBe(false);
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(root.props.accessibilityElementsHidden).toBe(true);
    expect(root.props.accessibilityRole).toBeUndefined();
  });

  it('not decorative: announced as an image named after the exercise', async () => {
    const root = await renderImage({ decorative: false });
    expect(root.props.accessible).toBe(true);
    expect(root.props.accessibilityRole).toBe('image');
    expect(root.props.accessibilityLabel).toBe('Leg press');
    expect(screen.getByRole('image', { name: 'Leg press' })).toBeTruthy();
  });

  it('thumb is 48 dp square; card keeps 16:9 within 360 dp minus padding', async () => {
    const thumb = flat((await renderImage({ size: 'thumb' })).props.style);
    expect(THUMB_SIZE).toBe(48);
    expect(thumb.width).toBe(48);
    expect(thumb.height).toBe(48);

    await screen.unmount();
    const card = flat((await renderImage({ size: 'card' })).props.style);
    expect(card.width).toBe('100%');
    expect(card.aspectRatio).toBeCloseTo(16 / 9);
    expect(CARD_MAX_HEIGHT).toBe(160);
    // The width cap keeps the ratio when the height cap would bind.
    expect(card.maxWidth).toBeCloseTo((CARD_MAX_HEIGHT * 16) / 9);
    // Jest has no layout engine: this checks the style values; the emulator screenshots check real layout.
    // On the cover (360 dp, 16 dp gutters): the laid-out box is 16:9 and at most 160 dp high.
    const w = Math.min(360 - 2 * 16, card.maxWidth as number);
    const h = w / (card.aspectRatio as number);
    expect(h).toBeLessThanOrEqual(CARD_MAX_HEIGHT + 0.001);
    expect(w / h).toBeCloseTo(16 / 9);
  });

  it('every imageId in EXERCISE_LIBRARY renders without throwing', async () => {
    const ids = libraryImageIds();
    // Every imageId anywhere in the library is visited, not just the walked sections.
    const all = JSON.stringify(EXERCISE_LIBRARY).match(/"imageId":/g) ?? [];
    expect(ids.length).toBe(all.length);
    for (const { imageId, kind } of ids) {
      await render(
        <ThemeProvider>
          <ExerciseImage imageId={imageId} name={imageId} kind={kind} testID={`img-${imageId}`} />
        </ThemeProvider>,
      );
      // A drawing where the set has one, else the placeholder
      const id = exerciseFrames(imageId) ? `img-${imageId}-source` : `img-${imageId}-placeholder`;
      expect(screen.getByTestId(id, H)).toBeTruthy();
      await screen.unmount();
    }
  });

  it('uses the bundled source once IMAGE_SOURCES has the imageId', async () => {
    const src = { uri: 'file:///fixtures/leg-press.png' };
    setImageSourcesForTests({ 'leg-press': src });
    expect(imageSourceFor('leg-press')).toBe(src);
    expect(imageSourceFor('chest-press')).toBeNull();
    await renderImage({ size: 'card', imageId: 'leg-press' });
    expect(screen.getByTestId('img-source', H).props.source).toEqual(src);
    expect(screen.queryByTestId('img-placeholder', H)).toBeNull();
  });

  it.each(['dark', 'light'] as const)(
    'a drawing sits on a white tile in both themes, untinted (%s): the card shows start and end, the thumb the start',
    async (scheme) => {
      useSettings.setState({ themePreference: scheme });
      const start = { uri: 'file:///fixtures/start.webp' };
      const end = { uri: 'file:///fixtures/end.webp' };
      setImageSourcesForTests({ 'leg-press': { start, end } });
      const card = await renderImage({ size: 'card', imageId: 'leg-press' });
      expect(flat(card.props.style).backgroundColor).toBe(DRAWING_BG);
      expect(screen.getByTestId('img-source', H).props.source).toEqual(start);
      expect(screen.getByTestId('img-source-end', H).props.source).toEqual(end);
      for (const id of ['img-source', 'img-source-end']) expect(flat(screen.getByTestId(id, H).props.style).tintColor).toBeUndefined();
      await screen.unmount();
      const thumb = await renderImage({ size: 'thumb', imageId: 'leg-press' });
      expect(flat(thumb.props.style).backgroundColor).toBe(DRAWING_BG);
      expect(screen.getByTestId('img-source', H).props.source).toEqual(start);
      expect(screen.queryByTestId('img-source-end', H)).toBeNull();
    },
  );

  it('a thumb with a drawing is a button that opens start and end large, labelled; preview={false} keeps it a plain tile', async () => {
    const root = await renderImage({ imageId: 'leg-press', name: 'Leg press' });
    // The real bundled set: leg-press is a generated drawing (Everkinetic #0127)
    expect(exerciseFrames('leg-press')).toEqual({
      start: { kind: 'drawing', Drawing: DRAWINGS['0127-relaxation.svg'] },
      end: { kind: 'drawing', Drawing: DRAWINGS['0127-tension.svg'] },
    });
    expect(root.props.accessible).toBe(false);
    const open = screen.getByRole('button', { name: 'How Leg press moves: start and end' });
    await fireEvent.press(open);
    expect(screen.getByTestId('img-preview-start', H)).toBeTruthy();
    expect(screen.getByTestId('img-preview-end', H)).toBeTruthy();
    expect(screen.getByText('Start')).toBeTruthy();
    expect(screen.getByText('End')).toBeTruthy();
    await screen.unmount();
    await renderImage({ imageId: 'leg-press', preview: false });
    expect(screen.queryByTestId('img-open', H)).toBeNull();
    // The placeholder never opens anything
    await screen.unmount();
    await renderImage();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
