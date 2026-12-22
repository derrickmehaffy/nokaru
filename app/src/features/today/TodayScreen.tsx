import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useIsFocused, useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router';
import { defaultSlot as slotFor } from '@nokaru/shared';

import { apiFetch } from '@/api/client';
import { useAuthGateCovered } from '@/auth/gate';
import { handleForbidden } from '@/auth/state';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { dayOffCopy } from '@/features/dayoff/copy';
import { markDayOff, unmarkDayOff } from '@/features/dayoff/data';
import { DayMenu } from '@/features/dayoff/DayMenu';
import { DayOffLine } from '@/features/dayoff/DayOffLine';
import { useDayTags } from '@/features/daytags/data';
import { DayTagSheet } from '@/features/daytags/DayTagSheet';
import { DayTagsRow } from '@/features/daytags/DayTagsRow';
import { useIsDayOff } from '@/features/dayoff/useDayOff';
import { UpdatePrompt } from '@/features/appConfig/UpdatePrompt';
import { historyCopy } from '@/features/history/copy';
import { NoticeBanner } from '@/features/notices/NoticeBanner';
import { CheckInBanner, useCheckInBanner } from '@/features/checkin/CheckInBanner';
import { checkinCopy } from '@/features/checkin/copy';
import { useDeviceToday } from '@/features/gym/MoveSummary';
import { useHealthConnection } from '@/features/health/connect';
import { healthCopy, hfmt } from '@/features/health/copy';
import { stepsChipState, useTodaySteps } from '@/features/health/stepsToday';
import { TodayWorkoutCard } from '@/features/gym/TodayWorkoutCard';
import { useGymFirst } from '@/features/gym/gymFirst';
import type { ShownHint } from '@/features/gym/RecoveryLine';
import { RecoveryInfoSheet } from '@/features/health/recovery/hint';
import { StartWorkoutRow } from '@/features/activity/StartWorkoutRow';
import { TodaySessionRow } from '@/features/gym/TodaySessionRow';
import type { Slot } from '@/data/schema';
import { syncAll } from '@/data/sync';
import { deviceTimeZone } from '@/setup/profile';
import { useLogDraft } from '@/state/draft';
import { useNetwork, useNetworkWatcher } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { useSyncStatus } from '@/state/syncStatus';
import { useTheme } from '@/theme/ThemeProvider';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { useKeyboardAwareScroll } from '@/ui/useKeyboardAwareScroll';
import { leftoverChipTitle, logLeftover, undoLeftover } from '@/features/leftovers/logic';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { parseWidgetAction } from '@/features/widget/links';
import { BannerSlot, pickBanner } from './BannerSlot';
import { FailedOpsSheet } from './FailedOpsSheet';
import { Hero } from './Hero';
import { LogBox } from './LogBox';
import {
  copyOf,
  dailyTargets,
  dateLabel,
  deleteMeal,
  heroState,
  latestTrendKg,
  logExactMeal,
  logTextMeal,
  nextMilestone,
  previousDate,
  totals,
  type ExactMeal,
} from './logic';
import { MealList } from './MealList';
import { usePendingDelete } from './pendingDelete';
import { QuickChips, type QuickChip } from './QuickChips';
import { StatChips, type Chip } from './StatChips';
import { UndoToast, useUndoToast } from './UndoToast';
import { logWeight } from '@/features/progress/logic';
import { WeighInSheet } from '@/features/progress/WeighInSheet';
import { WaterCard } from '@/features/water/WaterCard';
import { recipeMeal } from '@/features/recipes/logic';
import { RecentMeals } from '@/features/meal/RecentMeals';
import { useFavoriteRecipes } from '@/features/recipes/prefs';
import { unitFor } from '@/features/water/units';
import { useLocalDate, useTodayData } from './useTodayData';
import { useWelcomeBack, WelcomeBackCard } from './WelcomeBackCard';
import { offerDue } from '@/features/targetsUpdate/model';
import { TargetsUpdateBanner, TargetsUpdateSheet, useTargetsUpdate } from '@/features/targetsUpdate/TargetsUpdateSheet';
import { errorKind } from '@/features/meal/logSafe';
import { useUnitPrefs } from '@/units/display';
import { weightFigureOrBoth, weightSpoken } from '@/units/weight';

/** The weight chip's hint: what a tap does (UX deep dive #4). */
const WEIGH_IN_HINT = "Log today's weight";

export function TodayScreen() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  // The focused composer stays above the keyboard (edge to edge: the window no longer resizes)
  const { scrollRef, onScroll, padding: keyboardPadding } = useKeyboardAwareScroll();
  // The "Log food" app shortcut opens nokaru:///?focus=log: focus the box, nothing more
  const params = useLocalSearchParams<{ focus?: string; action?: string }>();
  const shortcutFocus = params.focus === 'log';
  // The widget's "Log meal" (nokaru://today?action=meal, app/today.tsx): the same focus, nothing
  // more. Only `action` is read (no prefilled text), and it's cleared once handled. Water and weight
  // are their screens' owners' (features/widget/links.ts).
  const widgetMeal = parseWidgetAction(params) === 'meal';
  const linkFocus = shortcutFocus || widgetMeal;
  // Both are one-shot: once LogBox has focused (onFocusHandled), the mount focus and the request
  // are reset, so a later remount (fold/unfold swaps the layout, a tab switch back) never refocuses.
  const [focusOnMount, setFocusOnMount] = useState(linkFocus);
  // One focus request per arrival of either link (adjusted while rendering, not in an effect).
  // QA 2's 1.7 smoke: the shortcut tapped while Today was already showing raised the keyboard but
  // never focused the box: its focus was read on mount only, and the param stayed set, so a second
  // shortcut didn't even change it. Now it's a request like the widget's, and cleared once seen.
  const [linkRequest, setLinkRequest] = useState(0);
  const [linkSeen, setLinkSeen] = useState(false);
  if (linkFocus !== linkSeen) {
    setLinkSeen(linkFocus);
    if (linkFocus) setLinkRequest((n) => n + 1);
  }
  const focusHandled = () => {
    setFocusOnMount(false);
    setLinkRequest(0);
  };
  // Cleared once seen, so the next shortcut or widget tap is a new arrival (the request above
  // stays until the box has focused).
  useEffect(() => {
    if (widgetMeal) router.setParams({ action: undefined });
  }, [widgetMeal, router]);
  // This screen's own navigation, not the global router: a launch by the shortcut mounts Today
  // before the navigation container is ready, where the router's setParams is dropped.
  const navigation = useNavigation();
  useEffect(() => {
    if (shortcutFocus) navigation.setParams({ focus: undefined } as never);
  }, [shortcutFocus, navigation]);
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  // Re-read on focus: a session opened or saved on Move shows here on return.
  const focused = useIsFocused();
  // A cold start mounts Today under the auth gate's cover (status loading until /api/me answers):
  // the link's focus waits until Today is the focused screen and actually on show.
  const gateCovered = useAuthGateCovered();
  useNetworkWatcher();
  const offline = useNetwork((s) => s.online === false);
  const expired = useSession((s) => s.expired);
  const profile = useProfile((s) => s.profile);
  const tz = profile?.timezone ?? deviceTimeZone();
  const units = profile?.units ?? 'imperial';
  const showBoth = useUnitPrefs().showBoth;

  const localDate = useLocalDate(tz);
  const { meals: allMeals, yesterdayDinner, saved, weights, counts, leftovers, week } = useTodayData(db, localDate);
  const favoriteRecipes = useFavoriteRecipes();

  // --- toast + deferred delete -------------------------------------------------
  const { toast, show: showToast, undo } = useUndoToast();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  const meals = useMemo(() => allMeals.filter((m) => !hidden.has(m.clientId)), [allMeals, hidden]);

  // --- numbers -------------------------------------------------------------------
  const targets = profile ? dailyTargets(profile, localDate) : null;
  const sum = totals(meals);
  const eaten = Math.round(sum.calories);
  const hero = targets ? heroState(eaten, targets.calories) : null;
  const segments = meals.map((m) => m.calories ?? 0).filter((n) => n > 0);

  const trendKg = latestTrendKg(weights);
  // No weigh-in yet: both weight chips show "—" (never "220.0 · 0.0 to go" from the start weight).
  const currentKg = trendKg;
  const milestone =
    profile && currentKg != null ? nextMilestone(profile.startWeightKg, profile.goalWeightKg, currentKg) : null;
  const prefs = { units, showBoth };
  const bare = (kg: number) => weightFigureOrBoth(kg, prefs);
  const unit = units === 'imperial' ? 'lb' : 'kg';
  // Steps: the phone's own day (PM ruling), Health Connect asked only once connected
  const stepsDay = useDeviceToday();
  const todaySteps = useTodaySteps(db, stepsDay);
  const hc = useHealthConnection({ probe: 'whenConnected' });
  const stepsState = stepsChipState({
    today: stepsDay,
    startDate: profile?.startDate ?? null,
    stepsTarget: profile?.stepsTarget ?? null,
    todaySteps,
    // Until Health Connect answers, a connected phone shows its stored day
    connected: hc.kind === 'connected' || hc.kind === 'checking',
  });
  const stepsChip: Chip =
    stepsState.kind === 'notConnected'
      ? {
          icon: 'footprint',
          tint: t.steps,
          name: 'Steps',
          value: '—',
          sub: healthCopy['steps.chip.notConnected'],
          spoken: healthCopy['steps.spoken.notConnected'],
          onPress: () => router.push('/settings/health' as Href),
          accessibilityHint: healthCopy['health.connect.cta'],
        }
      : (() => {
          const value = stepsState.steps != null ? stepsState.steps.toLocaleString('en-US') : '—';
          const sub = stepsState.kind === 'target' ? hfmt('steps.chip.of', { n: stepsState.target.toLocaleString('en-US') }) : healthCopy['steps.chip.sub'];
          const spoken = stepsState.steps != null ? `${value} ${sub}` : healthCopy['steps.spoken.none'];
          return { icon: 'footprint', tint: t.steps, name: 'Steps', value, sub, spoken };
        })();
  const stepsNotes: string[] = [];
  if (stepsState.kind === 'baseline') stepsNotes.push(checkinCopy['steps.baseline'].replace('{n}', String(stepsState.day)));
  if (stepsState.kind !== 'notConnected' && profile?.timezone && profile.timezone !== deviceTimeZone()) {
    stepsNotes.push(healthCopy['steps.tz']);
  }
  const chips: Chip[] = [
    stepsChip,
    {
      icon: 'monitor_weight',
      tint: t.accent,
      name: 'Trend weight',
      value: trendKg != null ? bare(trendKg) : '—',
      spoken: trendKg != null ? weightSpoken(trendKg, prefs) : '—',
      // With Show both the value carries both units, so the caption doesn't repeat one
      sub: showBoth ? 'trend' : `${unit} trend`,
      // A tap opens a quick weigh-in (UX deep dive #4: two taps from Today, not three on Progress)
      onPress: () => setWeighing(true),
      accessibilityHint: WEIGH_IN_HINT,
    },
    {
      icon: 'flag',
      tint: t.gold,
      name: 'Next milestone',
      value: milestone != null ? bare(milestone) : '—',
      spoken: milestone != null ? weightSpoken(milestone, prefs) : '—',
      sub: milestone != null && currentKg != null ? `${bare(Math.abs(currentKg - milestone))} to go` : 'milestone',
    },
  ];

  // --- writes --------------------------------------------------------------------

  const send = (text: string, slot: Slot) => {
    // The box is already cleared (LogBox); on a local write failure, give the text back.
    logTextMeal(db, { text, slot, tz, at: now() }).catch((e: unknown) => {
      console.warn('today: could not log the meal', errorKind(e));
      const draft = useLogDraft.getState();
      if (!draft.text) draft.setText(text);
    });
  };

  const quickLog = (meal: ExactMeal) => {
    logExactMeal(db, meal, { slot: useLogDraft.getState().slot ?? slotFor(new Date(now()), tz), tz, at: now() })
      .then((clientId) =>
        showToast(`Added ${meal.description}`, () => {
          deleteMeal(db, clientId).catch((e: unknown) => console.warn('today: undo failed', errorKind(e)));
        }),
      )
      .catch((e: unknown) => console.warn('today: could not log the quick-log', errorKind(e)));
  };

  const remove = (clientId: string) => {
    setHidden((h) => new Set(h).add(clientId));
    const unhide = () =>
      setHidden((h) => {
        const next = new Set(h);
        next.delete(clientId);
        return next;
      });
    showToast(
      'Meal deleted',
      unhide,
      () => {
        // Undo window over: the delete commits. The row stays hidden on success (it is tombstoned and
        // leaves the list on the next live read); un-hiding first flashed it back for a frame (QA 2, #648).
        deleteMeal(db, clientId)
          .catch((e: unknown) => {
            console.warn('today: could not delete the meal', errorKind(e));
            unhide();
          });
      },
    );
  };

  // A Delete from the meal detail: run it here, with the same Undo.
  const removeRef = useRef(remove);
  useEffect(() => {
    removeRef.current = remove;
  });
  const pendingDelete = usePendingDelete((s) => s.clientId);
  useEffect(() => {
    if (!pendingDelete) return;
    const id = usePendingDelete.getState().take(localDate, true);
    if (id) removeRef.current(id);
  }, [pendingDelete, localDate]);

  const quickChips: QuickChip[] = [];
  // Leftovers first, soonest to expire first: one tap logs it and uses it up (meal-finetune §G)
  for (const l of leftovers) {
    quickChips.push({
      key: `leftover-${l.clientId}`,
      title: leftoverChipTitle(l),
      onPress: () =>
        logLeftover(db, l, { slot: useLogDraft.getState().slot ?? slotFor(new Date(now()), tz), tz, at: now() })
          .then(({ clientId }) =>
            showToast(`Added ${l.name}`, () => {
              undoLeftover(db, clientId, l, now()).catch((e: unknown) => console.warn('today: undo failed', errorKind(e)));
            }),
          )
          .catch((e: unknown) => console.warn('today: could not log the leftover', errorKind(e))),
    });
  }
  if (yesterdayDinner) {
    quickChips.push({
      key: 'yesterday',
      title: "↻ Yesterday's dinner",
      onPress: () => quickLog(copyOf(yesterdayDinner)),
    });
  }
  for (const s of saved) {
    quickChips.push({
      key: s.clientId,
      title: s.name,
      onPress: () =>
        quickLog({
          description: s.description.trim() || s.name,
          items: s.items,
          calories: s.calories,
          proteinG: s.proteinG,
          source: 'saved',
          savedMeal: s.documentId,
        }),
    });
  }
  // Favorite recipes (REC-03): one tap logs a serving, exact
  for (const r of favoriteRecipes) {
    quickChips.push({
      key: `recipe-${r.documentId}`,
      title: r.title,
      icon: 'star',
      a11y: `Favorite recipe, ${r.title}. Log one serving`,
      onPress: () => quickLog(recipeMeal(r, 1)),
    });
  }

  // --- day tags (P15): "Tagged: …" and "Tag today" under the weight chips; the sheet is last on the screen
  const tags = useDayTags(db, localDate);
  const [tagging, setTagging] = useState(false);
  const tagsEl = <DayTagsRow tags={tags} onOpen={() => setTagging(true)} />;

  // --- day off (spec §8.6: one neutral line; nothing else on the screen changes) -----
  const isDayOff = useIsDayOff(db, localDate);
  const setDayOff = (off: boolean, withToast = true) => {
    const date = localDate;
    (off ? markDayOff(db, date) : unmarkDayOff(db, date))
      .then(() => {
        if (withToast) showToast(dayOffCopy[off ? 'toast.marked' : 'toast.unmarked'], () => setDayOff(!off, false));
      })
      .catch((e: unknown) => console.warn('today: could not change the day off', errorKind(e)));
  };

  // --- "Update my targets?" (targets-v2.md §3): a banner while due, its sheet at screen level ----
  const targetsUpdate = useTargetsUpdate();
  const [targetsDue, setTargetsDue] = useState(() => offerDue(now()));
  const [targetsSheet, setTargetsSheet] = useState(false);
  const targetsBannerRef = useRef<ComponentRef<typeof View>>(null);
  const closeTargets = () => {
    setTargetsSheet(false);
    setTargetsDue(offerDue(now()));
  };

  // --- banner --------------------------------------------------------------------
  const [sheet, setSheet] = useState(false);
  const [weighing, setWeighing] = useState(false);
  const saveWeighIn = (kg: number) =>
    logWeight(db, { weightKg: kg, tz, at: now() })
      .then(() => {
        setWeighing(false);
        // A notice (nothing to undo here, as on Progress): the chip's trend updates with it
        showToast(historyCopy['weighIn.saved'].replace('{day}', 'today'), null);
      })
      .catch((e: unknown) => console.warn('today: could not log the weigh-in', errorKind(e)));
  const unreachable = useSyncStatus((s) => s.unreachable);
  const banner = pickBanner({ expired, offline, unreachable, counts });
  const bannerEl = (
    <BannerSlot
      kind={banner}
      counts={counts}
      onReview={() => setSheet(true)}
      onRetry={() => {
        syncAll(db, apiFetch, { onForbidden: () => handleForbidden() }).catch((e: unknown) =>
          console.warn('today: retry failed', errorKind(e)),
        );
      }}
      onSignIn={() => router.replace('/login')}
    />
  );

  // The Monday check-in, under the sync slot (both can show); local reads only.
  const checkIn = useCheckInBanner(db);
  // Back after 7 or more days with nothing logged (coming-back.md A1): one quiet card, no counts
  const welcomeBack = useWelcomeBack(db, localDate);
  const checkInEl = (
    <>
      <CheckInBanner state={checkIn} onOpen={() => router.push('/checkin' as Href)} />
      {welcomeBack ? <WelcomeBackCard onWeigh={() => setWeighing(true)} onGym={() => router.push('/move' as Href)} onDismiss={welcomeBack.dismiss} afterBreak={welcomeBack.afterBreak} /> : null}
      {targetsUpdate && targetsDue ? <TargetsUpdateBanner openRef={targetsBannerRef} onOpen={() => setTargetsSheet(true)} /> : null}
      {/* The server needs a newer app (app-config minVersionCode): calm, never forced */}
      <UpdatePrompt />
      {/* Server notices (docs/contracts/notices.md): one calm banner, under the check-in */}
      <NoticeBanner focused={focused} />
    </>
  );

  const heroEl = (
    <Hero
      state={hero}
      eaten={eaten}
      target={targets?.calories ?? null}
      segments={segments}
      proteinG={sum.proteinG}
      proteinTarget={targets?.proteinG ?? null}
      week={week}
      onOpen={() => router.push('/nutrition?period=day' as Href)}
    />
  );
  const logEl = (
    <LogBox
      tz={tz}
      onSend={send}
      chips={
        <>
          <QuickChips chips={quickChips} />
          {/* The last few distinct meals, one tap each (meal/RecentMeals, App 3) */}
          <RecentMeals localDate={localDate} onLog={quickLog} />
        </>
      }
      autoFocus={focusOnMount}
      focusRequest={linkRequest}
      focusReady={focused && !gateCovered}
      onFocusHandled={focusHandled}
    />
  );
  // Water (owner request): its adds and removes use this screen's undo toast
  const waterEl = <WaterCard db={db} date={localDate} tz={tz} unit={unitFor(units)} onToast={(message, onUndo) => showToast(message, onUndo, undefined, { place: 'top' })} />;
  // The workout card (Main / Today-inner mockups): the next session opens the plan preview (4b),
  // its gym button the gym picker; Resume opens the session (the gym day, deep dive #1) and the
  // readiness check opens Move. Its recovery hint's "Why?" opens the sheet here, at screen level
  // (COMMON §3: never inside a card).
  const [recoveryWhy, setRecoveryWhy] = useState<ShownHint | null>(null);
  const gymFirst = useGymFirst(db, isDayOff, focused);
  const workoutEl = (
    <TodayWorkoutCard
      db={db}
      refreshKey={focused}
      onOpen={() => router.push('/move')}
      // An open draft only: the gym day resumes it without a Start tap (sessionStart.ts)
      onResume={() => router.push('/gym/day')}
      onPlan={() => router.push('/gym/plan')}
      onAddGym={() => router.push('/settings/gyms/add')}
      onRecoveryWhy={setRecoveryWhy}
    />
  );
  const listEl = (
    <MealList
      meals={meals}
      tz={tz}
      offline={offline}
      onOpen={(clientId) => router.push(`/meal/${clientId}` as Href)}
      onDelete={remove}
    />
  );

  return (
    <View
      testID="today"
      // While another screen covers Today (the check-in sheet is a transparent modal route over it),
      // TalkBack can't reach Today underneath: accessibilityViewIsModal is iOS-only
      importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!focused}
      style={{ flex: 1, backgroundColor: t.bg }}
    >
      <ScreenHeader
        title="Today"
        eyebrow={dateLabel(now(), tz)}
        right={
          <DayMenu
            isDayOff={isDayOff}
            onToggleDayOff={() => setDayOff(!isDayOff)}
            extra={[{ key: 'history', icon: 'history', title: historyCopy['menu.anotherDay'], onPress: () => router.push('/history' as Href) }]}
          />
        }
      />
      <ScrollView
        ref={scrollRef}
        testID="today-scroll"
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.content, keyboardPadding(CONTENT_BOTTOM)]}
      >
        {isDayOff ? <DayOffLine onUndo={() => setDayOff(false)} /> : null}
        {wide ? (
          <View testID="today-wide" style={styles.columns}>
            <View style={styles.left}>
              {heroEl}
              <StatChips chips={chips} notes={stepsNotes} />
              {tagsEl}
              {waterEl}
            </View>
            <View style={styles.right}>
              {bannerEl}
              {checkInEl}
              {workoutEl}
              <StartWorkoutRow refreshKey={focused} />
              <TodaySessionRow db={db} refreshKey={focused} />
              {logEl}
              {listEl}
            </View>
          </View>
        ) : (
          // The cover: logging comes right after the numbers (QA 2's audit, N3/T3): the meal box's
          // field and hint sit in the first screen at 1.0, first run and with data. Water, the
          // readiness/workout card and the rows under it follow, in their old order. On a gym day,
          // or with a session in progress, the workout card goes above the numbers (deep dive #1).
          <>
            {bannerEl}
            {checkInEl}
            {gymFirst ? workoutEl : null}
            {heroEl}
            <StatChips chips={chips} notes={stepsNotes} />
            {tagsEl}
            {logEl}
            {listEl}
            {waterEl}
            {gymFirst ? null : workoutEl}
            <StartWorkoutRow refreshKey={focused} />
            <TodaySessionRow db={db} refreshKey={focused} />
          </>
        )}
      </ScrollView>
      <UndoToast toast={toast} onUndo={undo} />
      <FailedOpsSheet db={db} visible={sheet} onClose={() => setSheet(false)} />
      <WeighInSheet
        // A fresh sheet (empty field, no error) each time it opens
        key={weighing ? 'open' : 'closed'}
        visible={weighing}
        title={historyCopy['weighIn.title'].replace('{day}', 'today')}
        units={units}
        onClose={() => setWeighing(false)}
        onSave={saveWeighIn}
      />
      {targetsSheet && targetsUpdate ? (
        <TargetsUpdateSheet db={db} update={targetsUpdate} onClose={closeTargets} onDone={() => setTargetsSheet(false)} returnFocusRef={targetsBannerRef} />
      ) : null}
      {recoveryWhy ? <RecoveryInfoSheet hint={recoveryWhy} onClose={() => setRecoveryWhy(null)} /> : null}
      {tagging ? <DayTagSheet db={db} today={localDate} yesterday={previousDate(localDate)} onClose={() => setTagging(false)} /> : null}
    </View>
  );
}

/** Room under Today's last card (plus the keyboard's height while it is up). */
const CONTENT_BOTTOM = 96;

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: CONTENT_BOTTOM, gap: 12 },
  columns: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  left: { flex: 1, gap: 12 },
  right: { flex: 1.25, gap: 12 },
});
