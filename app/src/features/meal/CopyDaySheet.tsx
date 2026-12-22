import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { groupThousands, SLOT_LABEL } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption, fonts } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';

import { canCopy, type Copyable } from './copyToToday';

/**
 * "Copy this day to today" (#384 P2): the day's meals, each ticked, to untick any before copying.
 * A meal without numbers can't be copied (nothing is estimated again) and says so.
 */
export function CopyDaySheet({
  open,
  day,
  meals,
  onClose,
  onCopy,
  title,
}: {
  open: boolean;
  /** "Tue, Nov 24": the day being copied. */
  day: string;
  /** The sheet's title when only one meal of the day is offered ("Copy breakfast to today", #973). */
  title?: string;
  meals: readonly Copyable[];
  onClose(): void;
  onCopy(meals: Copyable[]): void;
}) {
  return (
    <AdaptiveSheet open={open} onClose={onClose} cover="bottom" inner="pane" title={title ?? `Copy ${day} to today`} testID="copy-day-sheet">
      {/* Keyed by each open: the list starts with every copyable meal ticked */}
      {open ? <PickList key={String(open)} meals={meals} onClose={onClose} onCopy={onCopy} /> : null}
    </AdaptiveSheet>
  );
}

function PickList({ meals, onClose, onCopy }: { meals: readonly Copyable[]; onClose(): void; onCopy(meals: Copyable[]): void }) {
  const { t } = useTheme();
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(meals.filter(canCopy).map((m) => m.clientId)));
  const chosen = meals.filter((m) => picked.has(m.clientId));
  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <Text style={[caption, { color: t.muted }]}>Each meal keeps its own numbers and meal. Nothing is estimated again.</Text>
      <View style={{ gap: 4 }}>
        {meals.map((m) => {
          const ok = canCopy(m);
          const on = picked.has(m.clientId);
          const numbers = ok ? `${groupThousands(m.calories ?? 0)} kcal · ${Math.round((m.proteinG ?? 0) * 10) / 10} g protein` : 'No numbers yet · can’t copy';
          return (
            <Pressable
              key={m.clientId}
              accessibilityRole="checkbox"
              accessibilityLabel={`${SLOT_LABEL[m.slot]}: ${m.description}, ${numbers}`}
              accessibilityState={{ checked: on, disabled: !ok }}
              disabled={!ok}
              onPress={() => toggle(m.clientId)}
              style={styles.row}
            >
              <Icon name={on ? 'check_box' : 'check_box_outline_blank'} filled={on} color={ok ? (on ? t.accent : t.text) : t.muted} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={2} style={[body, { color: ok ? t.text : t.muted, fontFamily: fonts.body600 }]}>
                  {m.description}
                </Text>
                <Text style={[caption, { color: t.muted }]}>{`${SLOT_LABEL[m.slot]} · ${numbers}`}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Button
        title={chosen.length === 1 ? 'Copy 1 meal' : `Copy ${chosen.length} meals`}
        disabled={chosen.length === 0}
        onPress={() => onCopy(chosen)}
      />
      <Button variant="plain" title="Cancel" onPress={onClose} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6 },
});
