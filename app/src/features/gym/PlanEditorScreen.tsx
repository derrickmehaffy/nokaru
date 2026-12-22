/**
 * The plan editor (training-plans.md §7a, #1002): the plan's name, weeks, lighter weeks and their
 * weight, and its days in order. A day opens the day editor (PlanDayEditor.tsx): pushed on the cover
 * screen, beside the days on the inner one (SplitPane). Save makes one write (planEditor.ts).
 *
 * - The draft is the editor store's (planEditorStore.ts); an entry point opens it. With none open
 *   the screen says so.
 * - Cover first (gym mode): one column, every target at least 56 dp, Up / Down / Remove buttons
 *   instead of drag so TalkBack and one thumb can reorder. A chosen lighter week says so in words.
 * - Save sits in a pinned footer. When it can't save, the reason is the line above it (and its
 *   hint), never only a greyed button. A template plan whose content changed says "Editing makes
 *   this your own plan" there first.
 * - Plan, day and lift names are the user's text: plain Text, never inside a copy string.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MAX_PLAN_DAYS, MAX_PLAN_WEEKS, MAX_SETS, PLAN_NAME_MAX } from '@nokaru/shared';
import { useRouter, type Href } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { GymField } from '@/features/gyms/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SplitPane } from '@/ui/SplitPane';
import { useIsWide } from '@/ui/layout';

import { copy, fmt, liftWord, plural } from './copy';
import { TooManyPlans } from './planLibrary';
import { DayEditorBody } from './PlanDayEditor';
import {
  addDay,
  dayMostSets,
  draftIssues,
  editableDraft,
  minWeeks,
  moveDay,
  ownPlanNotice,
  PlanChangedElsewhere,
  removeDay,
  saveDraft,
  setLighterLoadPct,
  setName,
  setWeeks,
  toggleLighterWeek,
  type EditorDraft,
} from './planEditor';
import { usePlanEditor } from './planEditorStore';
import { planRowsAll } from './trainingPlans';
import { RowActions } from './planEditorUi';
import { GymButton, SectionLabel, Stepper } from './ui';

/** The one line that says why Save can't go yet: the first issue, in words (never the value). */
export function issueLine(d: EditorDraft): string | null {
  const issues = draftIssues(d);
  const first = issues[0];
  if (!first) return null;
  const n = first.dayKey ? d.days.findIndex((x) => x.key === first.dayKey) + 1 : 0;
  if (!first.dayKey) return first.field === 'name' ? copy['planEdit.issue.name'] : copy['planEdit.issue.plan'];
  const day = d.days[n - 1]!;
  if (!first.liftKey && first.field === 'name') return fmt('planEdit.issue.dayName', { n });
  if (!first.liftKey && first.field === 'lifts' && day.lifts.length === 0) return fmt('planEdit.issue.noLifts', { n });
  const most = dayMostSets(d, day);
  if (most.sets > MAX_SETS) return fmt('planEdit.issue.cap', { n, sets: most.sets, week: most.week });
  return fmt('planEdit.issue.day', { n });
}

export function PlanEditorScreen() {
  const { t } = useTheme();
  const on = useAppConfig((c) => c.trainingPlans);
  const draft = usePlanEditor((s) => s.draft);
  // Leaving the editor any way (Back, the system back, a reset of the stack) drops the draft: nothing
  // was written, and the next entry point opens its own
  useEffect(() => () => usePlanEditor.getState().close(), []);
  const title = draft?.clientId ? copy['planEdit.title.edit'] : copy['planEdit.title.new'];
  return (
    <View testID="plan-editor" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={title} eyebrow="Gym" back />
      {on && draft ? (
        <EditorBody draft={draft} />
      ) : (
        <Text testID="plan-editor-none" style={[body, styles.pad, { color: t.muted }]}>
          {on ? copy['planEdit.none'] : copy['plans.off']}
        </Text>
      )}
    </View>
  );
}

function EditorBody({ draft }: { draft: EditorDraft }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const wide = useIsWide();
  const update = usePlanEditor((s) => s.update);
  const open = usePlanEditor((s) => s.open);
  const close = usePlanEditor((s) => s.close);
  const weekReps = useAppConfig((c) => c.planWeekReps);
  const [selected, setSelected] = useState<string | null>(draft.days[0]?.key ?? null);
  // A save's message is about the draft it tried: shown only while that draft is the open one, so any
  // later edit (or a reload) clears it (QA 2's #1002 checklist)
  const [tried, setTried] = useState<{ kind: 'tooMany' | 'changed' | 'failed'; draft: EditorDraft } | null>(null);
  const problem = tried && tried.draft === draft ? tried.kind : null;
  const setProblem = (kind: 'tooMany' | 'changed' | 'failed' | null) => setTried(kind ? { kind, draft } : null);
  // The day shown beside the days (inner screen): the first one when the chosen day was removed
  const shown = selected !== null && draft.days.some((d) => d.key === selected) ? selected : (draft.days[0]?.key ?? null);

  const floor = minWeeks(draft);
  const blocked = issueLine(draft);
  const say = (m: string) => AccessibilityInfo.announceForAccessibility(m);

  const save = () => {
    if (blocked) return say(blocked);
    try {
      saveDraft(db, draft);
    } catch (e) {
      const p = e instanceof TooManyPlans ? 'tooMany' : e instanceof PlanChangedElsewhere ? 'changed' : 'failed';
      setProblem(p);
      say(copy[p === 'tooMany' ? 'planEdit.tooMany' : p === 'changed' ? 'planEdit.changed' : 'planEdit.failed']);
      return;
    }
    say(copy['planEdit.saved']);
    close();
    if (router.canGoBack()) router.back();
  };
  const reload = () => {
    const row = planRowsAll(db).find((r) => r.clientId === draft.clientId);
    const fresh = row ? editableDraft(row) : null;
    setProblem(null);
    if (fresh) open(fresh);
    else close();
  };
  const cancel = () => {
    close();
    if (router.canGoBack()) router.back();
  };
  const editDay = (key: string) => {
    setSelected(key);
    if (!wide) router.push({ pathname: '/settings/plan-edit-day', params: { key } } as unknown as Href);
  };

  const list = (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <GymField
        testID="plan-edit-name"
        label={copy['planEdit.name']}
        value={draft.name}
        maxLength={PLAN_NAME_MAX}
        onChangeText={(v) => update((d) => setName(d, v))}
      />

      <SectionLabel>{copy['planEdit.weeks']}</SectionLabel>
      <Stepper
        minusLabel={copy['planEdit.weeks.less']}
        plusLabel={copy['planEdit.weeks.more']}
        onMinus={() => update((d) => setWeeks(d, d.weeks - 1))}
        onPlus={() => update((d) => setWeeks(d, d.weeks + 1))}
      >
        <Text testID="plan-edit-weeks" accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {fmt('planEdit.weeks.value', { n: draft.weeks, weeksWord: plural(draft.weeks, 'week', 'weeks') })}
        </Text>
      </Stepper>
      {floor > 1 && draft.weeks <= floor ? (
        <Text testID="plan-edit-weeks-floor" style={[caption, { color: t.muted }]}>
          {fmt('planEdit.weeks.floor', { week: floor })}
        </Text>
      ) : null}

      <SectionLabel>{copy['planEdit.lighter']}</SectionLabel>
      <Text style={[caption, { color: t.muted }]}>{copy['planEdit.lighter.hint']}</Text>
      <View style={styles.chips}>
        {Array.from({ length: Math.min(draft.weeks, MAX_PLAN_WEEKS) }, (_, i) => i + 1).map((w) => {
          const onW = draft.lighterWeeks.includes(w);
          return (
            <GymButton
              key={w}
              testID={`plan-edit-lighter-${w}`}
              label={onW ? fmt('planEdit.lighter.weekOn', { n: w }) : fmt('planEdit.lighter.week', { n: w })}
              icon={onW ? 'check' : undefined}
              accessibilityState={{ checked: onW }}
              primary={onW}
              onPress={() => update((d) => toggleLighterWeek(d, w))}
            />
          );
        })}
      </View>
      {weekReps && draft.lighterWeeks.length > 0 ? (
        <>
          <SectionLabel>{copy['planEdit.load']}</SectionLabel>
          <Stepper
            minusLabel={copy['planEdit.load.less']}
            plusLabel={copy['planEdit.load.more']}
            onMinus={() => update((d) => setLighterLoadPct(d, d.lighterLoadPct === null ? 95 : d.lighterLoadPct <= 50 ? 50 : d.lighterLoadPct - 5))}
            onPlus={() => update((d) => setLighterLoadPct(d, d.lighterLoadPct === null || d.lighterLoadPct >= 95 ? null : d.lighterLoadPct + 5))}
          >
            <Text testID="plan-edit-load" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
              {draft.lighterLoadPct === null ? copy['planEdit.load.off'] : fmt('planEdit.load.value', { pct: draft.lighterLoadPct })}
            </Text>
          </Stepper>
        </>
      ) : null}

      <SectionLabel>{copy['planEdit.days']}</SectionLabel>
      {draft.days.map((day, i) => {
        const most = dayMostSets(draft, day);
        return (
          <View key={day.key} testID={`plan-edit-day-${i}`} style={[styles.card, { backgroundColor: wide && shown === day.key ? t.surfaceHi : t.surface }]}>
            <Text style={[caption, { color: t.muted }]}>{fmt('plans.day', { n: i + 1 })}</Text>
            <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {day.name}
            </Text>
            <Text style={[caption, { color: most.sets > MAX_SETS ? t.text : t.muted }]}>
              {day.lifts.length === 0 ? copy['planEdit.day.noLifts'] : fmt('planEdit.day.lifts', { n: day.lifts.length, liftWord: liftWord(day.lifts.length), sets: most.sets })}
            </Text>
            <RowActions
              name={day.name}
              testID={`plan-edit-day-${i}`}
              onEdit={() => editDay(day.key)}
              onUp={i > 0 ? () => update((d) => moveDay(d, day.key, -1)) : undefined}
              onDown={i < draft.days.length - 1 ? () => update((d) => moveDay(d, day.key, 1)) : undefined}
              onRemove={draft.days.length > 1 ? () => update((d) => removeDay(d, day.key)) : undefined}
            />
          </View>
        );
      })}
      {draft.days.length < MAX_PLAN_DAYS ? (
        <GymButton
          testID="plan-edit-add-day"
          icon="add"
          label={copy['planEdit.day.add']}
          onPress={() => update((d) => addDay(d, fmt('planEdit.day.newName', { n: d.days.length + 1 })))}
        />
      ) : null}
    </ScrollView>
  );

  const message = problem === 'tooMany' ? copy['planEdit.tooMany'] : problem === 'changed' ? copy['planEdit.changed'] : problem === 'failed' ? copy['planEdit.failed'] : null;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <SplitPane listWidth={360} list={list} detail={shown ? <DayEditorBody dayKey={shown} /> : null} />
      </View>
      <View testID="plan-edit-footer" style={[styles.footer, { backgroundColor: t.surface, borderTopColor: t.border }]}>
        {ownPlanNotice(draft) ? (
          <Text testID="plan-edit-own" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
            {copy['planEdit.own']}
          </Text>
        ) : null}
        {message ? (
          <Text testID="plan-edit-problem" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {message}
          </Text>
        ) : blocked ? (
          <Text testID="plan-edit-blocked" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
            {blocked}
          </Text>
        ) : null}
        <View style={styles.footerRow}>
          <GymButton testID="plan-edit-cancel" label={copy['planEdit.cancel']} onPress={cancel} style={{ flex: 1 }} />
          {problem === 'changed' ? (
            <GymButton testID="plan-edit-reload" primary label={copy['planEdit.reload']} onPress={reload} style={{ flex: 1 }} />
          ) : (
            <GymButton
              testID="plan-edit-save"
              primary
              label={copy['planEdit.save']}
              accessibilityHint={blocked ?? undefined}
              accessibilityState={{ disabled: blocked !== null }}
              onPress={save}
              style={{ flex: 1, opacity: blocked ? 0.5 : 1 }}
            />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 22 },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { borderRadius: radii.lg, padding: 16, gap: 6 },
  footer: { padding: 12, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  footerRow: { flexDirection: 'row', gap: 8 },
});
