import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { copy, fmt } from './copy';
import { librarySections, libraryTemplate, startFromTemplate, TooManyPlans, type LibraryTemplate } from './planLibrary';
import { PlanView } from './TrainingPlanScreen';
import { activePlanRow, useTrainingPlans, type RunnablePlan } from './trainingPlans';

const levelTitle = (level: LibraryTemplate['level']) => (level ? copy[`library.level.${level}`] : null);
const metaLine = (t: LibraryTemplate) => fmt('library.meta', { days: t.daysPerWeek, weeks: t.template.plan.weeks });

/**
 * Settings › Gym › Your plan › Plan library (training-plans.md §7, plan-tree.md): the bundled plans,
 * by level once the templates carry levels, each opening its details. Nothing here edits a plan.
 */
export function PlanLibraryScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const on = useAppConfig((c) => c.trainingPlans);
  return (
    <View testID="plan-library" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['library.title']} eyebrow="Gym" back />
      {on ? (
        <ScrollView contentContainerStyle={styles.content}>
          {librarySections().map((section) => (
            <View key={section.level ?? 'all'} style={styles.section}>
              {section.level ? (
                <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, paddingHorizontal: 6 }]}>
                  {levelTitle(section.level)}
                </Text>
              ) : null}
              {section.templates.map((lt) => (
                <Pressable
                  key={lt.template.id}
                  testID={`library-${lt.template.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${lt.template.name}, ${metaLine(lt)}`}
                  onPress={() => router.push({ pathname: '/settings/plan-template', params: { id: lt.template.id } } as unknown as Href)}
                  style={[styles.card, { backgroundColor: t.surface }]}
                >
                  <View style={styles.cardText}>
                    <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{lt.template.name}</Text>
                    <Text style={[caption, { color: t.muted }]}>{metaLine(lt)}</Text>
                    <Text style={[caption, { color: t.muted }]}>{lt.template.summary}</Text>
                  </View>
                  <Icon name="chevron_right" size={24} color={t.muted} />
                </Pressable>
              ))}
            </View>
          ))}
          <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{copy['library.note']}</Text>
        </ScrollView>
      ) : (
        <Text style={[body, styles.pad, { color: t.muted }]}>{copy['plans.off']}</Text>
      )}
    </View>
  );
}

/** A template as a plan the read-only view can show (never stored, never run). */
const asViewPlan = (lt: LibraryTemplate): RunnablePlan => ({
  clientId: `template:${lt.template.id}`,
  documentId: '',
  name: lt.template.plan.name,
  revision: 1,
  weeks: lt.template.plan.weeks,
  days: lt.template.plan.days,
  lighterWeeks: lt.template.plan.lighterWeeks,
  weekSets: lt.template.plan.weekSets,
  weekdays: lt.template.plan.weekdays,
  lighterLoadPct: lt.template.plan.lighterLoadPct ?? null,
  updatedAt: '',
});

/**
 * Settings › … › Plan library › a plan: what it is, then "Use this plan" (added and in use from the
 * next workout) or "Add to my plans". One already started from this template isn't added twice:
 * the buttons use that one. Then its weeks and days, as Your plan shows a plan.
 */
export function PlanTemplateScreen({ id }: { id: string }) {
  const { t } = useTheme();
  const on = useAppConfig((c) => c.trainingPlans);
  const lt = libraryTemplate(id);
  return (
    <View testID="plan-template" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['library.title']} eyebrow="Gym" back />
      {!on ? (
        <Text style={[body, styles.pad, { color: t.muted }]}>{copy['plans.off']}</Text>
      ) : !lt ? (
        <Text testID="template-missing" style={[body, styles.pad, { color: t.muted }]}>
          {copy['library.missing']}
        </Text>
      ) : (
        <PlanView plan={asViewPlan(lt)} position={null} header={<TemplateHeader lt={lt} />} />
      )}
    </View>
  );
}

function TemplateHeader({ lt }: { lt: LibraryTemplate }) {
  const { t } = useTheme();
  const db = useDb();
  // Re-read with the plans (live): the buttons follow an add made here, or a pull
  const plans = useTrainingPlans(db);
  const mine = plans.find((p) => p.row.source === 'template' && p.row.templateId === lt.template.id)?.row ?? null;
  const inUse = mine !== null && activePlanRow(db)?.clientId === mine.clientId;
  const [message, setMessage] = useState<string | null>(null);

  const start = (use: boolean) => {
    try {
      startFromTemplate(db, lt.template.id, use);
    } catch (e) {
      const m = e instanceof TooManyPlans ? copy['library.full'] : copy['library.failed'];
      setMessage(m);
      AccessibilityInfo.announceForAccessibility(m);
      return;
    }
    const m = mine ? copy['library.switched'] : use ? copy['library.used'] : copy['library.added'];
    setMessage(m);
    AccessibilityInfo.announceForAccessibility(m);
  };

  const next = lt.next.map((nid) => libraryTemplate(nid)?.template.name).filter((n): n is string => !!n);
  return (
    <View style={styles.header}>
      <Text testID="template-meta" style={[caption, { color: t.muted }]}>
        {[levelTitle(lt.level), metaLine(lt)].filter(Boolean).join(' · ')}
      </Text>
      <Text style={[body, { color: t.text }]}>{lt.template.summary}</Text>
      <Text style={[caption, { color: t.muted }]}>{lt.template.equipment}</Text>
      {lt.notFor ? (
        <Text testID="template-not-for" style={[caption, { color: t.text }]}>
          {lt.notFor}
        </Text>
      ) : null}
      {next.length > 0 ? (
        <Text testID="template-next" style={[caption, { color: t.muted }]}>
          {`${copy['library.next']}: ${next.join(', ')}`}
        </Text>
      ) : null}
      {mine ? (
        <Text testID="template-in-plans" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
          {inUse ? copy['library.inUse'] : copy['library.inPlans']}
        </Text>
      ) : null}
      <View style={styles.buttons}>
        {!inUse ? (
          <Pressable testID="template-use" accessibilityRole="button" onPress={() => start(true)} style={[styles.primary, { backgroundColor: t.accent }]}>
            <Text style={[label, { color: t.onAccent, fontFamily: fonts.body600 }]}>{copy['library.use']}</Text>
          </Pressable>
        ) : null}
        {!mine ? (
          <Pressable testID="template-add" accessibilityRole="button" onPress={() => start(false)} style={[styles.secondary, { backgroundColor: t.surface2 }]}>
            <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{copy['library.add']}</Text>
          </Pressable>
        ) : null}
      </View>
      {message ? (
        <Text testID="template-message" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  pad: { padding: 22 },
  section: { gap: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.lg, padding: 16, minHeight: 56 },
  cardText: { flex: 1, gap: 2 },
  header: { gap: 6, paddingHorizontal: 6 },
  // Wraps at large font: each button takes the full width
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  primary: { minHeight: 48, paddingHorizontal: 20, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  secondary: { minHeight: 48, paddingHorizontal: 20, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
