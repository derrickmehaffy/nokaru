/**
 * The gym chip (brief §3.1): "At {gym} · Open until 10 pm", "No gym set", or "Add your gym".
 * On the Move card and in the logger's header. Tapping it opens the gym picker; once the
 * session's gym is fixed (a set is logged) it is read-only and a tap or long-press shows
 * why. Gym mode: at least 56 dp tall, and the words wrap at large font sizes (never cut).
 *
 * It measures where it is on screen, so the picker can open as a menu anchored under it
 * on the inner screen.
 */
import { useRef, type ComponentRef } from 'react';
import { PixelRatio, Pressable, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { GYM_TARGET, MIN_TARGET } from './ui';

export type Anchor = { x: number; y: number };

export function GymChip({
  text,
  onPress,
  onLongPress,
  locked = false,
  hint,
  onAnchor,
  testID = 'gym-chip',
  inline = false,
}: {
  text: string;
  /** Opens the picker; without it (and without onLongPress) the chip is plain text. */
  onPress?: () => void;
  onLongPress?: () => void;
  /** Read-only: no chevron, and screen readers hear `hint`. */
  locked?: boolean;
  hint?: string;
  /** Where the chip's bottom centre is in the window (for an anchored menu). */
  onAnchor?: (a: Anchor) => void;
  testID?: string;
  /**
   * Small inline text instead of a pill (the gym day's strip, task COVER): no border or fill, a
   * 48 dp target, one line at normal text sizes (the words wrap at large text).
   */
  inline?: boolean;
}) {
  const { t } = useTheme();
  const oneLine = inline && PixelRatio.getFontScale() <= 1.3;
  const ref = useRef<ComponentRef<typeof View>>(null);
  const measure = () =>
    ref.current?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      if (Number.isFinite(x) && Number.isFinite(y)) onAnchor?.({ x: x + w / 2, y: y + h + 4 });
    });
  const interactive = !!onPress || !!onLongPress;

  const body = (
    <>
      <Icon name="location_on" size={inline ? 18 : 22} color={inline ? t.muted : t.text} />
      <Text
        testID={`${testID}-text`}
        numberOfLines={oneLine ? 1 : undefined}
        style={[label, { color: inline ? t.muted : t.text, fontFamily: inline ? fonts.body500 : fonts.body600, flexShrink: 1 }]}
      >
        {text}
      </Text>
      {interactive && !locked ? <Icon name="expand_more" size={inline ? 18 : 22} color={t.muted} /> : null}
    </>
  );
  const pill = {
    minHeight: GYM_TARGET,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    alignSelf: 'flex-start' as const,
    maxWidth: '100%' as const,
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface2,
  };
  const inlineStyle = {
    minHeight: MIN_TARGET,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    alignSelf: 'flex-start' as const,
    flexShrink: 1,
    maxWidth: '100%' as const,
    gap: 4,
  };
  const style = inline ? inlineStyle : pill;

  if (!interactive) {
    return (
      <View ref={ref} testID={testID} style={style}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      ref={ref}
      testID={testID}
      accessibilityRole="button"
      accessibilityHint={locked ? hint : undefined}
      onLayout={measure}
      onPress={() => {
        measure();
        onPress?.();
      }}
      onLongPress={onLongPress}
      delayLongPress={500}
      style={({ pressed }) => [style, { opacity: pressed ? 0.8 : 1 }]}
    >
      {body}
    </Pressable>
  );
}
