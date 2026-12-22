/**
 * "Move an item" (#973): which item, then which meal, in one sheet with big targets (the cover
 * screen at 2.0, and TalkBack): no drag gestures. The item becomes its own meal there (moveItem.ts).
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MealItem } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import type { Slot } from '@/data/schema';
import { groupThousands, SLOT_LABEL, SLOTS } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';

export const MOVE_COPY = {
  button: 'Move an item to another meal',
  title: 'Move an item',
  which: 'Which item?',
  where: 'To which meal?',
  note: 'It becomes its own meal there, at the same time, with its own numbers.',
  move: 'Move',
  cancel: 'Cancel',
  moved: (item: string, slot: string) => `Moved ${item} to ${slot}`,
  failed: "Couldn't move that. Try again.",
} as const;

export function MoveItemSheet({
  open,
  items,
  from,
  busy,
  onMove,
  onClose,
}: {
  open: boolean;
  items: readonly MealItem[];
  /** This meal's slot: not offered as a target. */
  from: Slot;
  busy: boolean;
  onMove(index: number, slot: Slot): void;
  onClose(): void;
}) {
  return (
    <AdaptiveSheet open={open} onClose={busy ? () => undefined : onClose} cover="bottom" inner="side" title={MOVE_COPY.title} testID="move-item-sheet">
      {open ? <Picker key="pick" items={items} from={from} busy={busy} onMove={onMove} onClose={onClose} /> : null}
    </AdaptiveSheet>
  );
}

function Picker({ items, from, busy, onMove, onClose }: { items: readonly MealItem[]; from: Slot; busy: boolean; onMove(i: number, s: Slot): void; onClose(): void }) {
  const { t } = useTheme();
  const [item, setItem] = useState<number | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const targets = SLOTS.filter((s) => s !== from);
  return (
    <>
      <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
        {MOVE_COPY.which}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={MOVE_COPY.which} style={{ gap: 4 }}>
        {items.map((it, i) => {
          const on = item === i;
          const numbers = `${groupThousands(it.calories)} kcal · ${Math.round(it.proteinG * 10) / 10} g protein`;
          return (
            <Pressable
              key={i}
              testID={`move-item-${i}`}
              accessibilityRole="radio"
              accessibilityLabel={`${it.name}, ${numbers}`}
              accessibilityState={{ checked: on }}
              onPress={() => setItem(i)}
              style={styles.row}
            >
              <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} color={on ? t.accent : t.muted} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={2} style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
                  {it.name}
                </Text>
                <Text style={[caption, { color: t.muted }]}>{numbers}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
        {MOVE_COPY.where}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={MOVE_COPY.where} style={styles.slots}>
        {targets.map((s) => {
          const on = slot === s;
          return (
            <Pressable
              key={s}
              testID={`move-to-${s}`}
              accessibilityRole="radio"
              accessibilityLabel={SLOT_LABEL[s]}
              accessibilityState={{ checked: on }}
              onPress={() => setSlot(s)}
              style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
            >
              <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{SLOT_LABEL[s]}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[caption, { color: t.muted }]}>{MOVE_COPY.note}</Text>
      <Button title={MOVE_COPY.move} busy={busy} disabled={item === null || slot === null || busy} onPress={() => item !== null && slot !== null && onMove(item, slot)} />
      <Button variant="plain" title={MOVE_COPY.cancel} disabled={busy} onPress={onClose} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6 },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { minHeight: 48, minWidth: 96, paddingHorizontal: 16, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
});
