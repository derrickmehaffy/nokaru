/**
 * Gym-mode primitives: ≥56 dp targets, state shown by text/icon as well as colour.
 */
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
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
      disabled={disabled}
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

/** Bottom sheet with the full stop-signs list. */
export function StopSignsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityLabel={copy['stop.close']}
        onPress={onClose}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }}
      />
      <View
        style={{
          maxHeight: '85%',
          backgroundColor: t.surface,
          borderTopLeftRadius: radii.lg,
          borderTopRightRadius: radii.lg,
          paddingBottom: insets.bottom,
        }}
      >
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' }}
        >
          <StopSignsPanel />
          <GymButton testID="stop-signs-close" label={copy['stop.close']} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

/** Header icon: one tap to the stop signs from any gym screen. */
export function StopSignsIconButton() {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        testID="stop-signs-button"
        accessibilityRole="button"
        accessibilityLabel={copy['stop.open']}
        onPress={() => setOpen(true)}
        style={{
          width: GYM_TARGET,
          height: GYM_TARGET,
          borderRadius: radii.full,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: t.surface2,
        }}
      >
        <Icon name="health_and_safety" color={t.text} />
      </Pressable>
      <StopSignsSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * The hold tier's emergency line (`ready.result.hold.urgent`, verbatim). Shown on the
 * result, the held gym screen and the held Move card, in the text colour with an icon
 * (never colour alone), and announced as an alert by screen readers.
 */
export function UrgentLine() {
  const { t } = useTheme();
  return (
    <View
      testID="ready-hold-urgent"
      accessible
      accessibilityRole="alert"
      accessibilityLabel={copy['ready.result.hold.urgent']}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        padding: 12,
        borderRadius: radii.sm,
        backgroundColor: t.surface2,
      }}
    >
      <Icon name="emergency" size={22} color={t.text} />
      <Text style={[body, { color: t.text, flex: 1 }]}>{copy['ready.result.hold.urgent']}</Text>
    </View>
  );
}

/** One calm line plus a text button that opens the full list. */
export function StopSignsRow() {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  // Large text: stack the link under the line instead of squeezing it.
  const stacked = useWindowDimensions().fontScale > 1.3;
  return (
    <View
      testID="stop-signs-row"
      style={{ flexDirection: stacked ? 'column' : 'row', alignItems: stacked ? 'flex-start' : 'center', gap: stacked ? 0 : 10 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: stacked ? undefined : 1 }}>
        <Icon name="health_and_safety" size={20} color={t.muted} />
        <Text style={[label, { color: t.muted, flex: 1 }]}>{copy['stop.summary']}</Text>
      </View>
      <Pressable
        testID="stop-signs-row-open"
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={{ minHeight: GYM_TARGET, justifyContent: 'center', paddingHorizontal: 8 }}
      >
        <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{copy['stop.open']}</Text>
      </Pressable>
      <StopSignsSheet open={open} onClose={() => setOpen(false)} />
    </View>
  );
}

/** Plain list of a machine's swaps (the library's, see library.ts), plus the machine itself. */
export function SwapSheet({
  open,
  exerciseId,
  machineName,
  swaps,
  selected,
  onClose,
  onPick,
}: {
  open: boolean;
  exerciseId: string;
  machineName: string;
  swaps: readonly { id: string; name: string; equipment: string; reason: string | null }[];
  selected: string | null;
  onClose: () => void;
  onPick: (swapId: string | null) => void;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const options = [
    { id: null as string | null, name: fmt('lift.swap.machine', { machine: machineName }), detail: '' },
    ...swaps.map((x) => ({ id: x.id as string | null, name: x.name, detail: x.reason ? `${x.equipment} · ${x.reason}` : x.equipment })),
  ];
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel={copy['stop.close']} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} />
      <View
        testID={`swap-sheet-${exerciseId}`}
        style={{
          maxHeight: '85%',
          backgroundColor: t.surface,
          borderTopLeftRadius: radii.lg,
          borderTopRightRadius: radii.lg,
          paddingBottom: insets.bottom,
        }}
      >
        <ScrollView contentContainerStyle={{ padding: 20, gap: 8, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
          <Text accessibilityRole="header" style={[title, { color: t.text }]}>
            {copy['lift.swap.list']}
          </Text>
          {options.map((o) => {
            const isSel = o.id === selected;
            return (
              <Pressable
                key={o.id ?? 'machine'}
                testID={`swap-${exerciseId}-${o.id ?? 'machine'}`}
                accessibilityRole="button"
                accessibilityState={{ selected: isSel }}
                onPress={() => onPick(o.id)}
                style={{
                  minHeight: GYM_TARGET,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingVertical: 8,
                  paddingHorizontal: 12,
                  borderRadius: radii.md,
                  backgroundColor: isSel ? t.surfaceHi : t.surface2,
                }}
              >
                <Icon name={isSel ? 'check_circle' : 'radio_button_unchecked'} color={isSel ? t.accent : t.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={[body, { color: t.text }]}>{o.name}</Text>
                  {o.detail ? <Text style={[label, { color: t.muted }]}>{o.detail}</Text> : null}
                </View>
              </Pressable>
            );
          })}
          <GymButton label={copy['stop.close']} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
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
