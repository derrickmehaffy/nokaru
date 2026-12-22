import { useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';

import { BROWSE_COPY } from './copy';
import { EQUIPMENT_CHOICES, FREEZES_LABEL, GOOD_FOR, KCAL_BANDS, KEEPS_MINS, MEALS, MINE, NO_FILTERS, PROTEIN_MINS, TIMES, keepsLabel, proteinLabel, timeLabel, type BrowseFilters } from './model';

const toggle = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** The most ingredient words in each of Includes and Leave out. */
const MAX_WORDS = 10;

/**
 * "Filter recipes" (R3): every filter in one sheet, mounted at screen level (COMMON §3). Changes
 * apply as they're made, so the count in "Show N recipes" is live; that button only closes.
 */
export function FiltersSheet({
  open,
  onClose,
  filters: f,
  onChange,
  count,
  mineOn,
  returnFocusRef,
}: {
  open: boolean;
  onClose: () => void;
  filters: BrowseFilters;
  onChange: (f: BrowseFilters) => void;
  /** How many recipes the filters (and search) leave. */
  count: number;
  /** Whether "My recipes" is a choice (user recipes are on). */
  mineOn: boolean;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}) {
  const set = (patch: Partial<BrowseFilters>) => onChange({ ...f, ...patch });
  const g = BROWSE_COPY.groups;
  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      cover="full"
      inner="side"
      title={BROWSE_COPY.sheetTitle}
      testID="recipe-filters"
      returnFocusRef={returnFocusRef}
      // Pinned under the groups, so the live count and Clear are always in view (QA 2 on #629).
      // "Show N" only closes the sheet, so a stray tap here is harmless.
      footer={
        <View style={styles.footer}>
          <Button variant="secondary" title={BROWSE_COPY.clear} onPress={() => onChange(NO_FILTERS)} />
          <View accessibilityLiveRegion="polite">
            <Button title={BROWSE_COPY.show(count)} onPress={onClose} />
          </View>
        </View>
      }
    >
      <View style={styles.sheet}>
        <Group title={g.meal}>
          {MEALS.map((m) => (
            <Choice key={m.tag} label={m.label} on={f.meals.includes(m.tag)} onPress={() => set({ meals: toggle(f.meals, m.tag) })} />
          ))}
        </Group>
        <Group title={g.time} radio>
          {TIMES.map((n) => (
            <Choice key={n} radio label={timeLabel(n)} on={f.time === n} onPress={() => set({ time: n })} />
          ))}
          <Choice radio label={BROWSE_COPY.any} on={f.time === null} onPress={() => set({ time: null })} />
        </Group>
        <Group title={g.kcal}>
          {KCAL_BANDS.map((b) => (
            <Choice key={b.band} label={b.label} on={f.kcal.includes(b.band)} onPress={() => set({ kcal: toggle(f.kcal, b.band) })} />
          ))}
        </Group>
        <Group title={g.protein} radio>
          {PROTEIN_MINS.map((n) => (
            <Choice key={n} radio label={proteinLabel(n)} on={f.protein === n} onPress={() => set({ protein: n })} />
          ))}
          <Choice radio label={BROWSE_COPY.any} on={f.protein === null} onPress={() => set({ protein: null })} />
        </Group>
        <Group title={g.highProtein}>
          <Choice label={`${g.highProtein}: ${BROWSE_COPY.highProteinHint}`} on={f.highProtein} onPress={() => set({ highProtein: !f.highProtein })} />
        </Group>
        <Words
          title={g.includes}
          words={f.includes}
          placeholder={BROWSE_COPY.includesPlaceholder}
          addLabel={BROWSE_COPY.addIncludes}
          testID="filter-includes"
          onChange={(includes) => set({ includes })}
        />
        <Words
          title={g.leaveOut}
          words={f.leaveOut}
          placeholder={BROWSE_COPY.leaveOutPlaceholder}
          addLabel={BROWSE_COPY.addLeaveOut}
          testID="filter-leave-out"
          onChange={(leaveOut) => set({ leaveOut })}
        />
        <Group title={g.goodFor}>
          {GOOD_FOR.map((x) => (
            <Choice key={x.tag} label={x.label} on={f.goodFor.includes(x.tag)} onPress={() => set({ goodFor: toggle(f.goodFor, x.tag) })} />
          ))}
        </Group>
        <Group title={g.equipment} hint={BROWSE_COPY.equipmentHint}>
          {EQUIPMENT_CHOICES.map((x) => (
            <Choice key={x.key} label={x.label} on={f.equipment.includes(x.key)} onPress={() => set({ equipment: toggle(f.equipment, x.key) })} />
          ))}
        </Group>
        <Group title={g.keeps} radio hint={BROWSE_COPY.keepsHint}>
          {KEEPS_MINS.map((n) => (
            <Choice key={n} radio label={keepsLabel(n)} on={f.keeps === n} onPress={() => set({ keeps: n })} />
          ))}
          <Choice radio label={BROWSE_COPY.any} on={f.keeps === null} onPress={() => set({ keeps: null })} />
        </Group>
        <Group title={g.freezer}>
          <Choice label={FREEZES_LABEL} on={f.freezes} onPress={() => set({ freezes: !f.freezes })} />
        </Group>
        <Group title={g.mine}>
          {MINE.filter((m) => mineOn || m.key !== 'mine').map((m) => (
            <Choice key={m.key} label={m.label} on={f.mine.includes(m.key)} onPress={() => set({ mine: toggle(f.mine, m.key) })} />
          ))}
        </Group>
      </View>
    </AdaptiveSheet>
  );
}

function Group({ title, radio, hint, children }: { title: string; radio?: boolean; hint?: string; children: ReactNode }) {
  const { t } = useTheme();
  return (
    <View accessibilityRole={radio ? 'radiogroup' : undefined} accessibilityLabel={title} style={styles.group}>
      <Text accessibilityRole="header" style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>
        {title}
      </Text>
      {hint ? <Text style={[caption, { color: t.muted }]}>{hint}</Text> : null}
      <View style={styles.choices}>{children}</View>
    </View>
  );
}

function Choice({ label: text, on, radio, onPress }: { label: string; on: boolean; radio?: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'checkbox'}
      accessibilityState={{ checked: on }}
      accessibilityLabel={text}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: on ? t.accent : t.surface2 }]}
    >
      {on ? <Icon name="check" size={16} color={t.onAccent} /> : null}
      <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{text}</Text>
    </Pressable>
  );
}

/** Typed ingredient words, shown as chips with ✕. */
function Words({
  title,
  words,
  placeholder,
  addLabel,
  testID,
  onChange,
}: {
  title: string;
  words: string[];
  placeholder: string;
  addLabel: string;
  testID: string;
  onChange: (w: string[]) => void;
}) {
  const { t } = useTheme();
  const [draft, setDraft] = useState('');
  const word = draft.trim().replace(/\s+/g, ' ').slice(0, 40);
  const full = words.length >= MAX_WORDS;
  const add = () => {
    if (!word || full) return;
    if (!words.some((w) => w.toLowerCase() === word.toLowerCase())) onChange([...words, word]);
    setDraft('');
  };
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>
        {title}
      </Text>
      <View style={styles.addRow}>
        <TextInput
          testID={`${testID}-input`}
          accessibilityLabel={title}
          placeholder={placeholder}
          placeholderTextColor={t.muted}
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          returnKeyType="done"
          editable={!full}
          style={[styles.input, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
        />
        <Button variant="secondary" title={BROWSE_COPY.add} accessibilityLabel={addLabel} disabled={!word || full} onPress={add} />
      </View>
      {words.length > 0 ? (
        <View style={styles.choices}>
          {words.map((w) => (
            <RemovableChip key={w} label={w} removeLabel={BROWSE_COPY.remove(`${title}: ${w}`)} onRemove={() => onChange(words.filter((x) => x !== w))} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** An applied filter as a chip with ✕ (the sheet's words, and the line under the count). */
export function RemovableChip({ label: text, removeLabel, onRemove }: { label: string; removeLabel: string; onRemove: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={removeLabel} onPress={onRemove} style={[styles.chip, { backgroundColor: t.surface2 }]}>
      <Text style={[label, { fontFamily: fonts.body600, color: t.text }]}>{text}</Text>
      <Icon name="close" size={18} color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: 16 },
  group: { gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full },
  addRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  input: { ...body, flexGrow: 1, flexBasis: 160, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: 12 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
});
