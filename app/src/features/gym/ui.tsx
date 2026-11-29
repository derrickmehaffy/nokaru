/**
 * Gym-mode primitives: ≥56 dp targets, state shown by text/icon as well as colour.
 */
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label, sectionLabel, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt, stopSignKeys, type CopyKey } from './copy';

export const GYM_TARGET = 56;

export function GymButton({
  label: text,
  onPress,
  onLongPress,
  primary,
  icon,
  testID,
  accessibilityLabel,
  accessibilityState,
  style,
  disabled,
}: {
  label: string;
  onPress?: () => void;
  onLongPress?: () => void;
  primary?: boolean;
  icon?: string;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean; disabled?: boolean };
  style?: ViewStyle;
  disabled?: boolean;
}) {
  const { t } = useTheme();
  const fg = primary ? t.onAccent : t.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? text}
      accessibilityState={{ disabled, ...accessibilityState }}
      onPress={disabled ? undefined : onPress}
      onLongPress={disabled ? undefined : onLongPress}
      delayLongPress={600}
      style={({ pressed }) => [
        {
          minHeight: primary ? 64 : GYM_TARGET,
          minWidth: GYM_TARGET,
          borderRadius: radii.md,
          paddingHorizontal: 16,
          paddingVertical: 8,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          backgroundColor: primary ? t.accent : t.surface2,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={22} color={fg} /> : null}
      <Text style={[title, { color: fg, textAlign: 'center', flexShrink: 1 }]}>{text}</Text>
    </Pressable>
  );
}

export function Card({ children, active, testID }: { children: ReactNode; active?: boolean; testID?: string }) {
  const { t } = useTheme();
  return (
    <View
      testID={testID}
      style={{
        backgroundColor: active ? t.surfaceHi : t.surface,
        borderRadius: radii.lg,
        padding: 16,
        gap: 12,
        borderWidth: active ? 1 : 0,
        borderColor: t.accentSoft,
      }}
    >
      {children}
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  const { t } = useTheme();
  return <Text style={[sectionLabel, { color: t.muted }]}>{children}</Text>;
}

/** − value + stepper. The middle is whatever the caller renders (Text or TextInput). */
export function Stepper({
  onMinus,
  onPlus,
  minusLabel,
  plusLabel,
  children,
}: {
  onMinus: () => void;
  onPlus: () => void;
  minusLabel: string;
  plusLabel: string;
  children: ReactNode;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <GymButton label="−" accessibilityLabel={minusLabel} onPress={onMinus} />
      <View style={{ flex: 1, alignItems: 'center' }}>{children}</View>
      <GymButton label="+" accessibilityLabel={plusLabel} onPress={onPlus} />
    </View>
  );
}

const ALL_STOP_KEYS: CopyKey[] = [
  ...Object.values(stopSignKeys).flat(),
  'stop.soreness',
];

/** The stop-signs list (keyed to the library's stopSigns ids). */
export function StopSignsPanel() {
  const { t } = useTheme();
  return (
    <View testID="stop-signs-panel" style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={[title, { color: t.text }]}>
        {copy['stop.title']}
      </Text>
      {ALL_STOP_KEYS.map((k) => (
        <View key={k} style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={[body, { color: t.text }]}>•</Text>
          <Text style={[body, { color: t.text, flex: 1 }]}>{copy[k]}</Text>
        </View>
      ))}
    </View>
  );
}

/** One tap from any gym screen to the stop signs. */
export function StopSignsButton() {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  return (
    <>
      <GymButton
        testID="stop-signs-button"
        icon="health_and_safety"
        label={copy['stop.title']}
        onPress={() => setOpen(true)}
      />
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top }}>
          <ScrollView contentContainerStyle={{ padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
            <StopSignsPanel />
            <GymButton testID="stop-signs-close" label={copy['stop.close']} onPress={() => setOpen(false)} />
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

export function Muted({ children, testID }: { children: ReactNode; testID?: string }) {
  const { t } = useTheme();
  return (
    <Text testID={testID} style={[label, { color: t.muted }]}>
      {children}
    </Text>
  );
}

export { fmt };
