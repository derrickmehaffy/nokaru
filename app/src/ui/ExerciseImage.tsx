/**
 * An exercise's picture, keyed by the library's imageId. Until images are bundled it is a calm
 * placeholder: a surfaceHi tile with a centred accent icon for the kind of move, no text, no border.
 * Decorative by default (the name sits beside it); pass decorative={false} to announce it.
 */
import type { JSX } from 'react';
import { Image, View, type ViewStyle } from 'react-native';

import { imageSourceFor } from '@/features/gym/images';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { Icon } from '@/ui/Icon';

export type ExerciseKind = 'strength' | 'cardio' | 'accessory';

export const THUMB_SIZE = 48;
export const CARD_MAX_HEIGHT = 160;
const CARD_RATIO = 16 / 9;

const ICONS: Record<ExerciseKind, string> = {
  strength: 'fitness_center',
  cardio: 'directions_walk',
  accessory: 'self_improvement',
};

export interface ExerciseImageProps {
  imageId: string;
  name: string;
  kind?: ExerciseKind;
  size?: 'thumb' | 'card';
  decorative?: boolean;
  testID?: string;
}

export function ExerciseImage({
  imageId,
  name,
  kind = 'strength',
  size = 'thumb',
  decorative = true,
  testID,
}: ExerciseImageProps): JSX.Element {
  const { t } = useTheme();
  const source = imageSourceFor(imageId);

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

  const a11y = decorative
    ? ({
        accessible: false,
        importantForAccessibility: 'no-hide-descendants',
        accessibilityElementsHidden: true,
      } as const)
    : ({ accessible: true, accessibilityRole: 'image', accessibilityLabel: name } as const);

  return (
    <View
      testID={testID}
      {...a11y}
      style={[
        box,
        {
          backgroundColor: t.surfaceHi,
          borderRadius: radii.md,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        },
      ]}
    >
      {source ? (
        <Image
          testID={testID ? `${testID}-source` : undefined}
          source={source}
          resizeMode="contain"
          style={{ width: '100%', height: '100%' }}
        />
      ) : (
        <View testID={testID ? `${testID}-placeholder` : undefined}>
          <Icon name={ICONS[kind]} size={size === 'thumb' ? 28 : 48} color={t.accent} />
        </View>
      )}
    </View>
  );
}
