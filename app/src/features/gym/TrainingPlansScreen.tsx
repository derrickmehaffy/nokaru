import { useRouter, type Href } from 'expo-router';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { copy } from './copy';
import { setActivePlan, useActivePlan, useTrainingPlans } from './trainingPlans';

/** From this font scale a plan's "View plan" button goes under its name, so a long name is never cut. */
export const LARGE_TEXT = 1.5;

/**
 * Settings › Gym › Your plan (training-plans.md §7): the built-in plan and every live plan, the one
 * the next Start runs marked "In use". Choosing one switches the active plan from the next workout;
 * a workout already open keeps its sets. A plan this build can't run is listed but can't be chosen.
 * New plan opens the plan editor (training-plans.md §7a) on a blank plan or a library plan's copy.
 */
export function TrainingPlansScreen() {
  const { t } = useTheme();
  const on = useAppConfig((c) => c.trainingPlans);
  return (
    <View testID="training-plans" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['plans.title']} eyebrow="Gym" back />
      {on ? (
        <PlanList />
      ) : (
        <Text style={[body, styles.off, { color: t.muted }]}>{copy['plans.off']}</Text>
      )}
    </View>
  );
}

function PlanList() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const plans = useTrainingPlans(db);
  const active = useActivePlan(db);
  const stacked = useWindowDimensions().fontScale >= LARGE_TEXT;
  // A plan added here (plan library) has no server id until it syncs: listed, not yet runnable. One
  // added "in use" is the one shown chosen, as it will be from its sync on
  const pendingActive = plans.find((p) => !p.row.documentId && p.row.active)?.row.clientId ?? null;
  const inUse = pendingActive ?? active?.plan.clientId ?? null;

  const choose = (clientId: string | null) => {
    if (clientId === inUse) return;
    try {
      setActivePlan(db, clientId);
    } catch {
      // Refused by the input check: nothing was written, the list stays as it is
      return;
    }
    AccessibilityInfo.announceForAccessibility(copy['plans.switched']);
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View accessibilityRole="radiogroup" accessibilityLabel={copy['plans.title']} style={[styles.card, { backgroundColor: t.surface }]}>
        <Choice
          testID="plan-choice-builtin"
          name={copy['plans.builtIn']}
          sub={inUse === null ? copy['plans.inUse'] : copy['plans.builtIn.sub']}
          checked={inUse === null}
          onPress={() => choose(null)}
        />
        {plans.map(({ row, plan }) => (
          <View key={row.clientId} testID={`plan-row-${row.clientId}`} style={[styles.planRow, { borderTopColor: t.border }, stacked && styles.planRowStacked]}>
            <Choice
              testID={`plan-choice-${row.clientId}`}
              name={row.name}
              sub={!row.documentId ? copy['plans.syncing'] : plan === null ? copy['plans.cantRun'] : inUse === row.clientId ? copy['plans.inUse'] : null}
              checked={inUse === row.clientId}
              disabled={plan === null}
              onPress={() => choose(row.clientId)}
              grow={!stacked}
            />
            {plan ? (
              <Pressable
                testID={`plan-view-${row.clientId}`}
                accessibilityRole="button"
                accessibilityLabel={`${copy['plans.view']}: ${row.name}`}
                onPress={() => router.push({ pathname: '/settings/plan', params: { id: row.clientId } } as unknown as Href)}
                style={[styles.view, { backgroundColor: t.surface2 }, stacked && styles.viewStacked]}
              >
                <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{copy['plans.view']}</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
      <Pressable
        testID="plans-new"
        accessibilityRole="button"
        accessibilityLabel={`${copy['planEdit.new']}, ${copy['planEdit.new.sub']}`}
        onPress={() => router.push('/settings/plan-new' as Href)}
        style={[styles.library, { backgroundColor: t.surface }]}
      >
        <View style={styles.names}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{copy['planEdit.new']}</Text>
          <Text style={[caption, { color: t.muted }]}>{copy['planEdit.new.sub']}</Text>
        </View>
        <Icon name="add" size={24} color={t.muted} />
      </Pressable>
      <Pressable
        testID="plans-library"
        accessibilityRole="button"
        accessibilityLabel={`${copy['library.open']}, ${copy['library.open.sub']}`}
        onPress={() => router.push('/settings/plan-library' as Href)}
        style={[styles.library, { backgroundColor: t.surface }]}
      >
        <View style={styles.names}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{copy['library.open']}</Text>
          <Text style={[caption, { color: t.muted }]}>{copy['library.open.sub']}</Text>
        </View>
        <Icon name="chevron_right" size={24} color={t.muted} />
      </Pressable>
      <Text testID="plans-note" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
        {copy['plans.note']}
      </Text>
      <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{copy['plans.web']}</Text>
    </ScrollView>
  );
}

/** One radio: the plan's name (the user's text, plain and wrapping) and a line under it. */
function Choice({
  testID,
  name,
  sub,
  checked,
  disabled = false,
  onPress,
  grow = true,
}: {
  testID: string;
  name: string;
  sub: string | null;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  grow?: boolean;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={sub ? `${name}, ${sub}` : name}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.choice, grow ? styles.grow : styles.full]}
    >
      <Icon name={checked ? 'radio_button_checked' : 'radio_button_unchecked'} filled={checked} size={24} color={disabled ? t.muted : t.text} />
      <View style={styles.names}>
        <Text style={[body, { color: disabled ? t.muted : t.text, fontFamily: checked ? fonts.body600 : fonts.body500 }]}>{name}</Text>
        {sub ? <Text style={[caption, { color: t.muted }]}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  library: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.lg, padding: 16, minHeight: 56 },
  off: { padding: 22 },
  card: { borderRadius: radii.lg, paddingHorizontal: 16, paddingVertical: 4 },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  planRowStacked: { flexDirection: 'column', alignItems: 'flex-start', paddingBottom: 12 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8 },
  grow: { flex: 1 },
  full: { alignSelf: 'stretch' },
  names: { flex: 1, gap: 2 },
  view: { minHeight: 48, paddingHorizontal: 16, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  viewStacked: { marginLeft: 36 },
});
