/**
 * New plan (training-plans.md §7a, #1002): start from nothing (one day, no lifts) or from a library
 * plan's copy, then the plan editor. A library start here is the user's own copy (`source: 'copy'`);
 * "Use this plan" in the library still starts one unedited. Template names are bundled text.
 */
import { useRouter, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { copy, fmt } from './copy';
import { blankDraft, templateDraft, type EditorDraft } from './planEditor';
import { usePlanEditor } from './planEditorStore';
import { libraryTemplates } from './planLibrary';
import { SectionLabel } from './ui';

export function PlanNewScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const on = useAppConfig((c) => c.trainingPlans);
  const start = (draft: EditorDraft | null) => {
    if (!draft) return;
    usePlanEditor.getState().open(draft);
    router.replace('/settings/plan-edit' as Href);
  };
  return (
    <View testID="plan-new" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['planEdit.new']} eyebrow="Gym" back />
      {on ? (
        <ScrollView contentContainerStyle={styles.content}>
          <Row testID="plan-new-blank" name={copy['planEdit.new.blank']} sub={copy['planEdit.new.blank.sub']} onPress={() => start(blankDraft(copy['planEdit.new.dayName']))} />
          <SectionLabel>{copy['planEdit.new.from']}</SectionLabel>
          {libraryTemplates().map((lt) => (
            <Row
              key={lt.template.id}
              testID={`plan-new-${lt.template.id}`}
              name={lt.template.name}
              sub={fmt('library.meta', { days: lt.daysPerWeek, weeks: lt.template.plan.weeks })}
              onPress={() => start(templateDraft(lt.template.id))}
            />
          ))}
        </ScrollView>
      ) : (
        <Text style={[body, styles.pad, { color: t.muted }]}>{copy['plans.off']}</Text>
      )}
    </View>
  );
}

function Row({ testID, name, sub, onPress }: { testID: string; name: string; sub: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${name}, ${sub}`} onPress={onPress} style={[styles.row, { backgroundColor: t.surface }]}>
      <View style={styles.names}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{name}</Text>
        <Text style={[caption, { color: t.muted }]}>{sub}</Text>
      </View>
      <Icon name="chevron_right" size={24} color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 22 },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.lg, padding: 16, minHeight: 56 },
  names: { flex: 1, gap: 2 },
});
