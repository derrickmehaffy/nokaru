import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';

import { BROWSE_COPY } from './copy';

export interface PopMenuItem {
  key: string;
  title: string;
  icon?: string;
  /** For a choice list: whether it's the current choice (a radio or a checkbox item). */
  checked?: boolean;
  onPress: () => void;
}

interface Props {
  /** The button that opens the menu, given the press handler and the ref to anchor to. */
  trigger: (p: { open: () => void; ref: React.RefObject<ComponentRef<typeof View> | null>; expanded: boolean }) => ReactNode;
  items: PopMenuItem[];
  label: string;
  testID: string;
  /** 'radio': one choice, the menu closes on a pick. 'checkbox': many, it stays open. Plain actions otherwise. */
  kind?: 'actions' | 'radio' | 'checkbox';
  /** Under the button's left edge (status line, chips) or right edge (the header ⋯). */
  align?: 'left' | 'right';
}

/**
 * A small popover menu under its button: the header ⋯, the sort and the Meal chip. The same shape
 * as Today's day menu, and drawn in a Modal so a list low on the cover can't push it off-screen.
 */
export function PopMenu({ trigger, items, label, testID, kind = 'actions', align = 'right' }: Props) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; x: number } | null>(null);
  const show = () => {
    setOpen(true);
    ref.current?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      if (Number.isFinite(x) && Number.isFinite(y) && (w > 0 || h > 0)) setAnchor({ top: y + h + 4, x: align === 'right' ? Math.max(8, width - (x + w)) : Math.max(8, x) });
    });
  };
  const menuWidth = Math.min(280, width - 16);
  // Kept on screen: a button near the bottom opens the menu above the bottom edge
  const top = Math.min(anchor?.top ?? insets.top + 68, Math.max(insets.top + 8, height - insets.bottom - 56 * items.length - 24));
  const side = align === 'right' ? { right: anchor?.x ?? 16 + insets.right } : { left: Math.min(anchor?.x ?? 16, width - menuWidth - 8) };
  const role = kind === 'radio' ? 'radio' : kind === 'checkbox' ? 'checkbox' : 'menuitem';

  return (
    <>
      {trigger({ open: show, ref, expanded: open })}
      <Modal visible={open} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable
          testID={`${testID}-backdrop`}
          accessibilityRole="button"
          accessibilityLabel={BROWSE_COPY.closeMenu}
          style={StyleSheet.absoluteFill}
          onPress={() => setOpen(false)}
        />
        <View testID={testID} accessibilityRole="menu" accessibilityLabel={label} style={[styles.menu, side, { top, width: menuWidth, backgroundColor: t.surfaceHi }]}>
          {items.map((item) => (
            <Pressable
              key={item.key}
              testID={`${testID}-${item.key}`}
              accessibilityRole={role}
              accessibilityLabel={item.title}
              accessibilityState={kind === 'actions' ? undefined : { checked: !!item.checked }}
              onPress={() => {
                if (kind !== 'checkbox') setOpen(false);
                item.onPress();
              }}
              style={styles.item}
            >
              {kind === 'actions' ? (
                item.icon ? (
                  <Icon name={item.icon} color={t.muted} />
                ) : null
              ) : (
                <Icon
                  name={kind === 'radio' ? (item.checked ? 'radio_button_checked' : 'radio_button_unchecked') : item.checked ? 'check_box' : 'check_box_outline_blank'}
                  filled={item.checked}
                  color={item.checked ? t.accent : t.muted}
                />
              )}
              <Text style={[body, styles.itemText, { color: t.text }]} maxFontSizeMultiplier={1.6}>
                {item.title}
              </Text>
            </Pressable>
          ))}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  menu: { position: 'absolute', borderRadius: radii.md, paddingVertical: 6, elevation: 8 },
  item: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  itemText: { flex: 1, fontFamily: fonts.body500 },
});
