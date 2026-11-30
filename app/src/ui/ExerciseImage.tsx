/**
 * An exercise's picture, keyed by the library's imageId (features/gym/images.ts). With a drawing:
 * a white tile in both themes (the drawings' own backgrounds are white; never tinted), the start
 * frame as a thumb, or start and end side by side as a card. Without one: a calm placeholder, a
 * surfaceHi tile with a centred accent icon for the kind of move, no text, no border.
 * Decorative by default (the name sits beside it); pass decorative={false} to announce it.
 * A thumb with a drawing is also a button (`preview`, default on) that opens the card in a
 * dialog, so the start and end of the move can be seen at a readable size.
 */
import { useState, type JSX } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { exerciseFrames, type Frame } from '@/features/gym/images';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';

export type ExerciseKind = 'strength' | 'cardio' | 'accessory';

export const THUMB_SIZE = 48;
export const CARD_MAX_HEIGHT = 160;
const CARD_RATIO = 16 / 9;
/** The drawings' baked-in background: the tile matches it in both themes. */
export const DRAWING_BG = '#FFFFFF';

const ICONS: Record<ExerciseKind, string> = {
  strength: 'fitness_center',
  cardio: 'directions_walk',
  accessory: 'self_improvement',
};

export const previewCopy = {
  a11y: 'How {name} moves: start and end',
  start: 'Start',
  end: 'End',
  close: 'Close',
} as const;
const pfmt = (s: string, name: string) => s.replace('{name}', name);

export interface ExerciseImageProps {
  imageId: string;
  name: string;
  kind?: ExerciseKind;
  size?: 'thumb' | 'card';
  decorative?: boolean;
  /** A thumb with a drawing opens it large (default true). Off where the thumb sits inside another button. */
  preview?: boolean;
  testID?: string;
}

export function ExerciseImage({
  imageId,
  name,
  kind = 'strength',
  size = 'thumb',
  decorative = true,
  preview = true,
  testID,
}: ExerciseImageProps): JSX.Element {
  const { t } = useTheme();
  const frames = exerciseFrames(imageId);
  const [open, setOpen] = useState(false);
  const opens = frames !== null && size === 'thumb' && preview;

  const box: ViewStyle =
    size === 'thumb'
      ? { width: THUMB_SIZE, height: THUMB_SIZE }
      : {
          width: '100%',
          // Capping the width (not only the height) keeps 16:9 when the 160 dp cap binds.
          maxWidth: CARD_MAX_HEIGHT * CARD_RATIO,
          maxHeight: CARD_MAX_HEIGHT,
          aspectRatio: CARD_RATIO,
          alignSelf: 'center',
        };

  // Hidden from screen readers when decorative, or inside the preview button (whose label says it)
  const a11y =
    decorative || opens
      ? ({
          accessible: false,
          importantForAccessibility: 'no-hide-descendants',
          accessibilityElementsHidden: true,
        } as const)
      : ({ accessible: true, accessibilityRole: 'image', accessibilityLabel: name } as const);

  const tile = (
    <View
      testID={testID}
      {...a11y}
      style={[
        box,
        {
          backgroundColor: frames ? DRAWING_BG : t.surfaceHi,
          borderRadius: radii.md,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        },
      ]}
    >
      {frames && size === 'thumb' ? (
        <FrameView frame={frames.start} testID={testID ? `${testID}-source` : undefined} style={{ width: '100%', height: '100%' }} />
      ) : frames ? (
        <Frames frames={frames} testID={testID ? `${testID}-source` : undefined} />
      ) : (
        <View testID={testID ? `${testID}-placeholder` : undefined}>
          <Icon name={ICONS[kind]} size={size === 'thumb' ? 28 : 48} color={t.accent} />
        </View>
      )}
    </View>
  );
  if (!opens) return tile;

  const label = pfmt(previewCopy.a11y, name);
  return (
    <>
      <Pressable
        testID={testID ? `${testID}-open` : undefined}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
        hitSlop={4}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        {tile}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setOpen(false)}>
        <Pressable
          accessibilityLabel={previewCopy.close}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.6)' }]}
          onPress={() => setOpen(false)}
        />
        <View style={styles.center} pointerEvents="box-none">
          <View testID={testID ? `${testID}-preview` : undefined} style={[styles.dialog, { backgroundColor: t.surfaceHi }]}>
            <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {name}
            </Text>
            <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ gap: 6 }}>
              <View style={{ backgroundColor: DRAWING_BG, borderRadius: radii.md, width: '100%', aspectRatio: CARD_RATIO }}>
                <Frames frames={frames} testID={testID ? `${testID}-preview` : undefined} />
              </View>
              <View style={{ flexDirection: 'row' }}>
                <Text style={[caption, styles.label, { color: t.muted }]}>{previewCopy.start}</Text>
                <Text style={[caption, styles.label, { color: t.muted }]}>{previewCopy.end}</Text>
              </View>
            </View>
            <Pressable
              testID={testID ? `${testID}-preview-close` : undefined}
              accessibilityRole="button"
              accessibilityLabel={previewCopy.close}
              onPress={() => setOpen(false)}
              style={[styles.close, { backgroundColor: t.surface2 }]}
            >
              <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{previewCopy.close}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

/** Start and end side by side, on the white tile they sit in. `${testID}` is the start, `-end` the end. */
function Frames({ frames, testID }: { frames: { start: Frame; end: Frame }; testID?: string }) {
  return (
    <View style={{ flexDirection: 'row', width: '100%', height: '100%', padding: 6, gap: 6 }}>
      <FrameView frame={frames.start} testID={testID ? (testID.endsWith('-preview') ? `${testID}-start` : testID) : undefined} style={{ flex: 1, height: '100%' }} />
      <FrameView frame={frames.end} testID={testID ? `${testID}-end` : undefined} style={{ flex: 1, height: '100%' }} />
    </View>
  );
}

/** A frame: a bundled image (contain), or a generated drawing filling its box (its viewBox keeps the ratio). */
function FrameView({ frame, testID, style }: { frame: Frame; testID?: string; style: ViewStyle }) {
  if (frame.kind === 'image') {
    return <Image testID={testID} source={frame.source} resizeMode="contain" style={style as never} />;
  }
  const { Drawing } = frame;
  return (
    <View testID={testID} style={style}>
      <Drawing width="100%" height="100%" />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 560, borderRadius: radii.lg, padding: 16, gap: 12 },
  label: { flex: 1, textAlign: 'center' },
  close: { minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
