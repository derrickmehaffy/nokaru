import { useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentRef } from 'react';
import { emaTrend, goalOf, localDateOf, MAINTAIN_CONSTANTS } from '@nokaru/shared';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { lastWeighIns, latestWeighIn, weighInsRaw, weighInsSince, weighInWindow } from '@/data/queries';
import { dateLabel, HERO_MAX_SCALE } from '@/features/today/logic';
import { useLocalDate } from '@/features/today/useTodayData';
import { unitFor } from '@/features/water/units';
import { deviceTimeZone } from '@/setup/profile';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, display, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { focusUntilKeyboard } from '@/ui/focusUntilKeyboard';
import { LiftChart } from './LiftChart';
import { rangeStart, weekChangeKg, type ChartRange } from './chart';
import { goalDateRange } from './goalDate';
import { HistoryPreview } from './HistoryPreview';
import { Staircase } from './Staircase';
import { staircase } from './staircase';
import { StepsProgress } from './StepsProgress';
import { ActiveProgress } from '@/features/activity/ActiveProgress';
import { BodyCard, MeasureSheet, PhotosSetupSheet } from './body/BodyCard';
import { MuscleSets, TypicalSheet } from './MuscleSets';
import { EffortWeeks } from '@/features/activity/EffortWeeks';
import { ConsistencyCard } from '@/features/history/ConsistencyCard';
import { MonthReviewTop, ShareMonthFor } from './MonthReview';
import { HeldWeighIns } from '@/features/health/HeldWeighIns';
import { healthCopy } from '@/features/health/copy';
import { WaterProgress } from './WaterProgress';
import { WeightChart } from './WeightChart';
import {
  bareWeight,
  logWeight,
  parseWeight,
  shortDate,
  TREND_MIN_WEIGH_INS,
  trendSummary,
  unitWord,
  weightInput,
  savedWeighInLine,
} from './logic';
import { useUnitPrefs } from '@/units/display';
import { weightFigureOrBoth, weightOther, weightSpoken, weightText } from '@/units/weight';

/**
 * Progress (phase 3): the trend hero with the week's change, the scale reading and the change
 * since the start, and an inline weigh-in field; the weight chart (30d / 90d / All); the
 * milestone staircase with a loose goal date; a History preview. The inner screen adds this
 * week's weigh-ins. Every trend here reads the same 90-day window as Today and the check-in.
 */
export function ProgressScreen() {
  const { t } = useTheme();
  const db = useDb();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  // Tabs on the cover (UX deep dive #10): one section at a time, not ~8 screens of scroll
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  // The "Log weight" app shortcut opens nokaru:///progress?focus=weight: focus the field only
  const router = useRouter();
  const shortcutFocus = useLocalSearchParams<{ focus?: string }>().focus === 'weight';
  const [tab, setTab] = useState<SectionId>('weight');
  // The link's arrival picks Weight, whichever tab was open (QA 2 on #761: it landed on Lifts). Set
  // while rendering, as React does for state that follows a prop: no state set inside an effect.
  const [seenFocus, setSeenFocus] = useState(shortcutFocus);
  if (shortcutFocus !== seenFocus) {
    setSeenFocus(shortcutFocus);
    if (shortcutFocus) setTab('weight');
  }
  const pick = (id: SectionId) => {
    // Leaving Weight ends the link's focus retries, so none lands after the user moved on (QA 2 on
    // #782: a tap on Body during the retries once left the keyboard up over Body)
    stopFocusing.current?.();
    stopFocusing.current = null;
    setTab(id);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  // A tab with nothing in it yet (Lifts with no workouts, say) lays out 0 tall: it says so
  const [tabEmpty, setTabEmpty] = useState(false);
  const profile = useProfile((s) => s.profile);
  // Maintenance mode (maintenance.md §5): the steady range instead of milestones and "since you started"
  const maintenanceGoal = useAppConfig((c) => c.maintenanceGoal);
  const steadyCentre = maintenanceGoal && profile && goalOf(profile) === 'maintain' ? (profile.maintainWeightKg ?? profile.goalWeightKg) : null;
  const tz = profile?.timezone ?? deviceTimeZone();
  const units = profile?.units ?? 'imperial';
  const showBoth = useUnitPrefs().showBoth;
  const prefs = { units, showBoth };
  const unit = unitWord(units);
  const today = useLocalDate(tz);
  // The link's arrival focuses the field until the keyboard is up: on a cold launch Android drops a
  // focus that comes before the window has input focus (QA 2 on #779: 0–2 in 5), so it retries
  // (focusUntilKeyboard). autoFocus is the first try and is spent once the field has had focus, so a
  // return to Weight doesn't open the keyboard again (QA 2 on #774). Then the param is cleared, so the
  // next arrival is a change again however Progress was left (QA 2 on #761); clearing it doesn't stop
  // the retries, unmounting does.
  const [autoFocusOnce, setAutoFocusOnce] = useState(shortcutFocus);
  const weightField = useRef<ComponentRef<typeof TextInput> | null>(null);
  const stopFocusing = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!shortcutFocus) return;
    stopFocusing.current?.();
    stopFocusing.current = focusUntilKeyboard(weightField);
    router.setParams({ focus: undefined });
  }, [shortcutFocus, router]);
  useEffect(() => () => stopFocusing.current?.(), []);

  // The one weigh-in source (QA PR 16): the same window as Today's trend chip and the check-in.
  const weights = useLive(() => weighInWindow(db, today), [db, today], ['weight_entries']);
  // All weigh-ins since the start: the chart's "All" and the staircase's best so far.
  const start = profile?.startDate && profile.startDate <= today ? profile.startDate : today;
  const allWeights = useLive(() => weighInsSince(db, start, today), [db, start, today], ['weight_entries']);
  const [range, setRange] = useState<ChartRange>('30d');
  const [measuring, setMeasuring] = useState(false);
  const [photosSetup, setPhotosSetup] = useState(false);
  const [sharingMonth, setSharingMonth] = useState<string | null>(null);
  const [typicalFrom, setTypicalFrom] = useState<ComponentProps<typeof TypicalSheet>['from'] | null>(null);
  const recent = useLive(() => lastWeighIns(db, 7), [db], ['weight_entries']);
  const summary = trendSummary(weights, profile?.startWeightKg ?? null, units, showBoth);
  // The hero's scale line: the newest day's weigh-in by the shared pick, as the chart (#1036)
  const latest = useLive(() => latestWeighIn(db), [db], ['weight_entries']);
  const trend90 = useMemo(() => emaTrend([...weights]), [weights]);
  const trendAll = useMemo(() => emaTrend([...allWeights]), [allWeights]);
  const weekKg = weekChangeKg(trend90);
  const currentKg = summary.trendKg;
  const chartFrom = rangeStart(range, today, start);
  const chartInput =
    range === 'all'
      ? { weighIns: allWeights, trend: trendAll }
      : {
          weighIns: weights.filter((w) => w.localDate >= chartFrom),
          trend: trend90.filter((p) => p.localDate >= chartFrom),
        };
  // The staircase's best so far is the whole history; its current value is the hero's (Q2)
  const stairs =
    profile && currentKg != null
      ? staircase({
          startWeightKg: profile.startWeightKg,
          goalWeightKg: profile.goalWeightKg,
          trendKg: [...trendAll.map((p) => p.trendKg), currentKg],
          units,
        })
      : null;
  const goalDate = profile ? goalDateRange(trend90, profile.goalWeightKg, today) : null;

  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // After a save (#1136): it's saved, and with a second weigh-in that day, which one counts
  const [saved, setSaved] = useState<{ text: string; spoken: string } | null>(null);

  const save = async () => {
    const kg = parseWeight(text, units);
    if (kg == null) {
      setError(`Enter a weight in ${units === 'imperial' ? 'pounds' : 'kilograms'}.`);
      return;
    }
    setBusy(true);
    setSaved(null);
    try {
      const at = now();
      await logWeight(db, { weightKg: kg, tz, at });
      const day = localDateOf(new Date(at), tz);
      setSaved(savedWeighInLine(weighInsRaw(db, day, day), new Date(at).toISOString(), prefs));
      setText('');
      setError(null);
    } catch (e) {
      console.warn('progress: could not log the weight', e);
      setError("Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // Fewer than 3 weigh-ins: no trend yet. The hero shows the latest scale weight,
  // labelled as such, never as "Trend weight" (QA).
  const fewWeighIns = summary.trendKg != null && summary.days < TREND_MIN_WEIGH_INS && latest != null;
  const heroKg = fewWeighIns ? latest.weightKg : summary.trendKg;
  // The day's pick (A2), never "latest": a second weigh-in that day doesn't replace it (#1136)
  const scaleLine = fewWeighIns
    ? latest.localDate === today
      ? "Today's weigh-in"
      : `Weigh-in · ${shortDate(latest.localDate)}`
    : latest
    ? latest.localDate === today
      ? `Today's weigh-in ${weightFigureOrBoth(latest.weightKg, prefs)}`
      : `Weigh-in ${weightFigureOrBoth(latest.weightKg, prefs)} · ${shortDate(latest.localDate)}`
    : null;
  // Started today: "since this morning", not "since Dec 7" on Dec 7 (UX deep dive, QA 2 C3)
  const changeLine =
    steadyCentre == null && summary.change && profile?.startDate ? `${summary.change} since ${profile.startDate === today ? 'this morning' : shortDate(profile.startDate)}` : null;

  const hero = (
    <View style={[styles.hero, { backgroundColor: t.surfaceHi, borderColor: t.accentSoft }]}>
      <View style={styles.heroHead}>
        <Text testID="hero-label" accessibilityRole="header" style={[sectionLabel, { color: t.muted, flexShrink: 1 }]}>
          {fewWeighIns ? 'Trend needs a few more weigh-ins' : 'Trend weight'}
        </Text>
        {!fewWeighIns && weekKg != null ? <WeekChange kg={weekKg} units={units} showBoth={showBoth} /> : null}
      </View>
      <View
        accessible
        accessibilityLabel={
          heroKg == null
            ? 'No weigh-ins yet'
            : fewWeighIns
              ? `${latest.localDate === today ? "Today's weigh-in" : `Weigh-in on ${shortDate(latest.localDate)}`} ${weightSpoken(heroKg, prefs)}. Trend needs a few more weigh-ins`
              : `Trend weight ${weightSpoken(heroKg, prefs)}`
        }
        style={styles.heroNumber}
      >
        <Text testID="weight-hero" maxFontSizeMultiplier={HERO_MAX_SCALE} style={[display, { color: t.text }]}>
          {heroKg != null ? bareWeight(heroKg, units) : '—'}
        </Text>
        <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[styles.heroUnit, { color: t.muted }]}>
          {unit}
        </Text>
      </View>
      {heroKg != null && weightOther(heroKg, prefs) ? (
        <Text testID="weight-hero-other" importantForAccessibility="no" style={[label, { color: t.muted }]}>
          {weightOther(heroKg, prefs)}
        </Text>
      ) : null}
      {summary.trendKg == null ? (
        <Text style={[label, { color: t.muted }]}>Log your first weigh-in below.</Text>
      ) : null}
      {steadyCentre != null ? (
        <Text testID="progress-steady" style={[label, { color: t.muted }]}>
          {steadyLine(steadyCentre, summary.trendKg, prefs)}
        </Text>
      ) : null}
      {scaleLine || changeLine ? (
        <Text style={[label, { color: t.muted }]}>{[scaleLine, changeLine].filter(Boolean).join(' · ')}</Text>
      ) : null}

      <View style={styles.logRow}>
        <View style={[styles.field, { backgroundColor: t.surface2 }]}>
          <TextInput
            ref={weightField}
            autoFocus={autoFocusOnce}
            onFocus={() => setAutoFocusOnce(false)}
            accessibilityLabel={`Weight in ${units === 'imperial' ? 'pounds' : 'kilograms'}`}
            // TalkBack reads the error with the field (RN has no aria-describedby on Android)
            accessibilityHint={error ?? undefined}
            value={text}
            onChangeText={(v) => {
              setError(null);
              setSaved(null);
              setText(weightInput(v));
            }}
            onSubmitEditing={() => void save()}
            keyboardType="decimal-pad"
            inputMode="decimal"
            // Short on purpose: "Log weight" truncates at 200% in the inner column. The field sits by
            // "lb" and Save, and TalkBack reads "Weight in pounds"
            placeholder="Log"
            placeholderTextColor={t.muted}
            maxFontSizeMultiplier={HERO_MAX_SCALE}
            maxLength={5}
            style={[styles.input, { color: t.text }]}
          />
          <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[label, { color: t.muted }]}>
            {unit}
          </Text>
        </View>
        <View style={{ minWidth: 96 }}>
          <Button title="Save" accessibilityLabel="Save weight" busy={busy} onPress={() => void save()} />
        </View>
      </View>
      {saved ? (
        <View testID="weigh-in-saved" style={styles.note} accessible accessibilityLabel={saved.spoken} accessibilityLiveRegion="polite">
          <Icon name="check_circle" size={16} color={t.accent} />
          <Text style={[caption, { color: t.text, flex: 1 }]}>{saved.text}</Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.note} accessibilityLiveRegion="polite">
          <Icon name="error" size={16} color={t.text} />
          <Text style={[caption, { color: t.text, flex: 1 }]}>{error}</Text>
        </View>
      ) : null}
    </View>
  );

  const chart = (
    <WeightChart
      range={range}
      onRange={setRange}
      // The staircase's next step (best so far, A23), so the chart and the staircase agree after a rebound (PM ruling on #108)
      input={{ ...chartInput, endKg: currentKg, nextMilestoneKg: steadyCentre == null ? (stairs?.nextKg ?? null) : null, today, units }}
    />
  );
  const stairsEl = stairs && steadyCentre == null ? <Staircase view={stairs} goalDate={goalDate} /> : null;
  const historyEl = <HistoryPreview db={db} today={today} profile={profile} />;
  const consistencyEl = <ConsistencyCard db={db} today={today} startDate={profile?.startDate ?? null} units={units} onShareMonth={setSharingMonth} />;
  const liftsEl = <LiftChart db={db} units={units} />;
  // Nutrition details (owner request): calories and protein by day, week and month
  const nutritionEl = (
    <Pressable
      testID="progress-nutrition"
      accessibilityRole="link"
      accessibilityLabel="Nutrition: calories and protein by day, week and month"
      onPress={() => router.push('/nutrition?period=week' as Href)}
      style={[styles.card, styles.linkCard, { backgroundColor: t.surface }]}
    >
      <Icon name="restaurant" size={22} color={t.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>Nutrition</Text>
        <Text style={[caption, { color: t.muted }]}>Calories and protein by day, week and month</Text>
      </View>
      <Icon name="chevron_right" size={22} color={t.muted} />
    </Pressable>
  );
  const waterEl = <WaterProgress db={db} today={today} start={start} unit={unitFor(units)} />;
  const stepsEl = <StepsProgress db={db} today={today} start={start} target={profile?.stepsTarget ?? null} />;
  const activeEl = <ActiveProgress db={db} today={today} start={start} />;
  const effortEl = <EffortWeeks db={db} today={today} />;
  // P10: Body, next to Weight (once in each layout; progressBody.test pins it)
  const bodyEl = <BodyCard db={db} today={today} units={units} onMeasure={() => setMeasuring(true)} onPhotosSetup={() => setPhotosSetup(true)} />;
  // P5: this week's sets per muscle (once in each layout; progressMuscle.test pins it)
  const musclesEl = <MuscleSets db={db} today={today} onTypical={setTypicalFrom} />;

  const list = (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        Recent weigh-ins
      </Text>
      {recent.length === 0 ? <Text style={[label, { color: t.muted }]}>No weigh-ins yet.</Text> : null}
      {recent.map((w) => {
        const value = weightText(w.weightKg, prefs);
        const queued = w.documentId == null;
        return (
          <View
            key={w.clientId}
            testID="weigh-in"
            accessible
            accessibilityLabel={`${shortDate(w.localDate)}: ${weightSpoken(w.weightKg, prefs)}${w.source === 'health_connect' ? `, ${healthCopy['health.weight.via']}` : ''}${queued ? ', not synced yet' : ''}`}
            style={styles.row}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[body, { color: t.text }]}>{shortDate(w.localDate)}</Text>
              {queued ? (
                <View style={styles.note}>
                  <Icon name="schedule" size={14} color={t.muted} />
                  <Text style={[caption, { color: t.muted }]}>Not synced yet</Text>
                </View>
              ) : null}
              {w.source === 'health_connect' ? <Text style={[caption, { color: t.muted }]}>{healthCopy['health.weight.via']}</Text> : null}
            </View>
            <Text style={[styles.rowValue, { color: t.text }]}>{value}</Text>
          </View>
        );
      })}
    </View>
  );

  return (
    <View testID="progress" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title="Progress" eyebrow={dateLabel(now(), tz)} />
      {wide ? null : <SectionTabs selected={tab} onPick={pick} />}
      <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {/* Last month in review, on days 1–7 of a new month (owner decision 2026-12-03) */}
        <MonthReviewTop db={db} today={today} startDate={profile?.startDate ?? null} units={units} onShare={setSharingMonth} />
        {wide ? (
          <View testID="progress-wide" style={styles.columns}>
            <View style={styles.column}>
              {hero}
              {stairsEl}
              <HeldWeighIns />
              {list}
            </View>
            <View style={styles.column}>
              {chart}
              {bodyEl}
              {consistencyEl}
              {nutritionEl}
              {waterEl}
              {stepsEl}
              {activeEl}
              {effortEl}
              {musclesEl}
              {liftsEl}
              {historyEl}
            </View>
          </View>
        ) : (
          <>
            {/* One section at a time on the cover (UX deep dive #10); the inner screen shows them all */}
            <View
              key={tab}
              testID={`progress-section-${tab}`}
              style={styles.group}
              onLayout={(e) => {
                const none = e.nativeEvent.layout.height < 1;
                setTabEmpty((cur) => (cur === none ? cur : none));
              }}
            >
              {tab === 'weight' ? (
                <>
                  {hero}
                  {chart}
                  {stairsEl}
                  <HeldWeighIns />
                  {list}
                </>
              ) : tab === 'body' ? (
                bodyEl
              ) : tab === 'food' ? (
                <>
                  {consistencyEl}
                  {nutritionEl}
                  {waterEl}
                </>
              ) : tab === 'activity' ? (
                <>
                  {stepsEl}
                  {activeEl}
                  {effortEl}
                </>
              ) : tab === 'lifts' ? (
                <>
                  {musclesEl}
                  {liftsEl}
                </>
              ) : (
                historyEl
              )}
            </View>
            {tabEmpty ? (
              <Text testID="progress-tab-empty" style={[body, { color: t.muted, paddingHorizontal: 4 }]}>
                {tab === 'lifts' ? 'Lifts show here after your first gym session.' : 'Nothing here yet.'}
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
      {/* P10: last in the screen, so it covers the screen, not the Body card (QA 2 on #469) */}
      {measuring ? <MeasureSheet db={db} today={today} units={units} onClose={() => setMeasuring(false)} /> : null}
      {photosSetup ? <PhotosSetupSheet onClose={() => setPhotosSetup(false)} /> : null}
      {/* P5: last in the screen, so it covers the screen, not the muscle-sets card (QA 2, #473) */}
      {typicalFrom ? <TypicalSheet from={typicalFrom} onClose={() => setTypicalFrom(null)} /> : null}
      {/* The share card: last in the screen, so it covers the screen, not the review's card (QA 2 on #910) */}
      {sharingMonth ? <ShareMonthFor db={db} month={sharingMonth} today={today} startDate={profile?.startDate ?? null} units={units} onClose={() => setSharingMonth(null)} /> : null}
    </View>
  );
}

export const SECTIONS = [
  { id: 'weight', label: 'Weight' },
  { id: 'body', label: 'Body' },
  { id: 'food', label: 'Food' },
  { id: 'activity', label: 'Activity' },
  { id: 'lifts', label: 'Lifts' },
  { id: 'history', label: 'History' },
] as const;
export type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * The cover's tabs under the header (UX deep dive #10): one section of Progress at a time. Scrolls
 * sideways when the text is large; 48 dp tall, 8 dp apart (rubric T1).
 */
function SectionTabs({ selected, onPick }: { selected: SectionId; onPick: (id: SectionId) => void }) {
  const { t } = useTheme();
  // The selected tab stays in view: at large text the row scrolls, and a tab picked by the "Log
  // weight" link could sit off-screen (QA 2 on #761: Weight selected, row still at Lifts)
  const rowRef = useRef<ScrollViewInstance | null>(null);
  const xs = useRef<Partial<Record<SectionId, number>>>({});
  useEffect(() => {
    const x = xs.current[selected];
    if (x !== undefined) rowRef.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  }, [selected]);
  return (
    <ScrollView
      ref={rowRef}
      testID="progress-sections"
      horizontal
      showsHorizontalScrollIndicator={false}
      // A horizontal ScrollView shrinks by default (flexShrink 1), which clipped the chips under
      // 48 dp on the cover (QA 2 on #641): the row keeps its content's height.
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={styles.chips}
      accessibilityRole="tablist"
      accessibilityLabel="Progress sections"
    >
      {SECTIONS.map((s) => {
        const on = s.id === selected;
        return (
          <Pressable
            key={s.id}
            testID={`progress-chip-${s.id}`}
            accessibilityRole="tab"
            accessibilityLabel={s.label}
            accessibilityState={{ selected: on }}
            onLayout={(e) => {
              xs.current[s.id] = e.nativeEvent.layout.x;
            }}
            onPress={() => onPick(s.id)}
            style={({ pressed }) => [
              styles.chip,
              { backgroundColor: on ? t.surfaceHi : pressed ? t.surfaceHi : t.surface2, borderColor: on ? t.accent : t.border },
            ]}
          >
            <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{s.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** "↓ 0.9 lb this week": the trend's change over 7 days, neutral colours either way. */
function WeekChange({ kg, units, showBoth }: { kg: number; units: 'imperial' | 'metric'; showBoth: boolean }) {
  const { t } = useTheme();
  const shown = bareWeight(Math.abs(kg), units);
  const amount = weightText(Math.abs(kg), { units, showBoth });
  const icon = shown === '0.0' ? 'trending_flat' : kg < 0 ? 'trending_down' : 'trending_up';
  const words = shown === '0.0' ? 'No change this week' : `${kg < 0 ? 'Down' : 'Up'} ${weightSpoken(Math.abs(kg), { units, showBoth })} this week`;
  return (
    <View accessible accessibilityLabel={words} style={styles.week}>
      <Icon name={icon} size={18} color={t.accent} />
      <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>
        {shown === '0.0' ? 'No change' : amount} this week
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  heroHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  week: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  column: { flex: 1, gap: 12 },
  group: { gap: 12 },
  chips: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  chip: { flexShrink: 0, minHeight: 48, paddingHorizontal: 16, borderRadius: radii.full, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 16, paddingBottom: 96, gap: 12 },
  columns: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  hero: { borderRadius: radii.lg, borderWidth: 1, padding: 18, gap: 8 },
  heroNumber: { flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' },
  heroUnit: { fontFamily: fonts.numeral500, fontSize: 26, lineHeight: 32 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 },
  field: {
    flex: 1,
    minWidth: 140,
    minHeight: 56,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  input: { flex: 1, fontFamily: fonts.numeral700, fontSize: 18, fontVariant: ['tabular-nums'], paddingVertical: 8 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  linkCard: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: 6, gap: 12 },
  rowValue: { fontFamily: fonts.numeral700, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] },
});

/**
 * Maintenance mode's line (maintenance.md §5): the steady range, and where the trend is against it.
 * Plain words, no praise or alarm: in range, a little above, a little below.
 */
export function steadyLine(centreKg: number, trendKg: number | null, prefs: Parameters<typeof weightText>[1]): string {
  const band = MAINTAIN_CONSTANTS.bandKg;
  const range = `Steady range ${weightText(centreKg - band, prefs)}–${weightText(centreKg + band, prefs)}`;
  if (trendKg == null) return range;
  const where = trendKg > centreKg + band ? 'trend a little above' : trendKg < centreKg - band ? 'trend a little below' : 'trend in range';
  return `${range} · ${where}`;
}
