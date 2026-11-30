import { useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { dayOffCopy } from './copy';

export interface DayMenuItem {
  key: string;
  icon: string;
  title: string;
  onPress: () => void;
}

interface Props {
  /** Whether the day is a day off now (the first item toggles it). */
  isDayOff: boolean;
  onToggleDayOff: () => void;
  /** More items under the toggle (PR 2: "Log a weigh-in for Wed"). */
  extra?: DayMenuItem[];
}

/**
 * The header ⋯ "Day menu" (Today, a past day): a popover under the button, per the
 * HistoryDay-cover mockup. The first item marks or unmarks the day off.
 */
export function DayMenu({ isDayOff, onToggleDayOff, extra = [] }: Props) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const button = useRef<ComponentRef<typeof View>>(null);
  const [open, setOpen] = useState(false);
  // Under the button, right-aligned to it (the header's height differs on the cover and inner
  // screens). Until measured, the cover's header height.
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const show = () => {
    setOpen(true);
    button.current?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      if (Number.isFinite(x) && Number.isFinite(y) && (w > 0 || h > 0)) setAnchor({ top: y + h + 4, right: Math.max(8, width - (x + w)) });
    });
  };
  const items: DayMenuItem[] = [
    {
      key: 'dayoff',
      icon: 'beach_access',
      title: isDayOff ? dayOffCopy['menu.unmark'] : dayOffCopy['menu.mark'],
      onPress: onToggleDayOff,
    },
    ...extra,
  ];

  return (
    <>
      <Pressable
        ref={button}
        testID="day-menu-button"
        accessibilityRole="button"
        accessibilityLabel={dayOffCopy['menu.label']}
        accessibilityState={{ expanded: open }}
        onPress={show}
        style={styles.button}
      >
        <Icon name="more_horiz" color={t.muted} />
      </Pressable>
      <Modal
        visible={open}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable
          testID="day-menu-backdrop"
          accessibilityRole="button"
          accessibilityLabel="Close the menu"
          style={StyleSheet.absoluteFill}
          onPress={() => setOpen(false)}
        />
        <View
          testID="day-menu"
          accessibilityRole="menu"
          accessibilityLabel={dayOffCopy['menu.label']}
          style={[
            styles.menu,
            { top: anchor?.top ?? insets.top + 68, right: anchor?.right ?? 16 + insets.right, backgroundColor: t.surfaceHi },
          ]}
        >
          {items.map((item, i) => (
            <View key={item.key}>
              <Pressable
                accessibilityRole="menuitem"
                accessibilityLabel={item.title}
                // The day-off hint is read with its item, not as a separate stop after it
                accessibilityHint={i === 0 ? dayOffCopy[isDayOff ? 'menu.hint.off' : 'menu.hint'] : undefined}
                onPress={() => {
                  setOpen(false);
                  item.onPress();
                }}
                style={styles.item}
              >
                <Icon name={item.icon} color={t.muted} />
                <Text style={[body, styles.itemText, { color: t.text }]} maxFontSizeMultiplier={1.6}>
                  {item.title}
                </Text>
              </Pressable>
              {i === 0 ? (
                // The hint belongs to the day-off item, so it sits right under it
                <Text
                  style={[caption, styles.hint, { color: t.muted }]}
                  maxFontSizeMultiplier={1.6}
                  importantForAccessibility="no"
                  accessibilityElementsHidden
                >
                  {dayOffCopy[isDayOff ? 'menu.hint.off' : 'menu.hint']}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  menu: {
    position: 'absolute',
    width: 240,
    borderRadius: radii.md,
    paddingVertical: 6,
    elevation: 8,
  },
  item: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  itemText: { flex: 1, fontFamily: fonts.body500 },
  hint: { paddingHorizontal: 16, paddingLeft: 52, paddingBottom: 8, marginTop: -6 },
});
