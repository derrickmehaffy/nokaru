/**
 * Move tab card: the next (or in-progress) gym session plus the last 3 sessions.
 * Route-agnostic: the host decides what "Start" opens (the GymDayScreen) and where
 * "+ Add a gym" goes.
 *
 * Before a session the card shows the gym chip (brief §3.1): "At {gym} · Open until 10 pm"
 * for the gym the next session would be at, "Add your gym" with no gyms, and with a trip
 * "Using {gym} until {date} · End trip". The chip opens the gym picker. While a session is
 * open (Resume), the chip shows that session's gym as plain text: it is changed in the
 * logger, before the first set.
 *
 * With the check-in reminder on (Settings › Gym, J2), a line under the chip says how you
 * check in at that gym: "Check in: key fob".
 *
 * From plan week 5 a second card offers the bonus incline walk (`gym.today.bonus`, plan I2),
 * with the minutes the walk would be at that gym's treadmill. A saved walk (no sets) reads as
 * `move.recent.walk` in Recent sessions.
 *
 * While a walk is in progress (kv `gym.walk`), that card is its Resume card instead (QA #78
 * follow-up): "Resume walk · {min} min left" (ticking), "Rate your walk" once it ended unrated,
 * or "Unfinished walk from {date} · Finish or discard" when stale (incline.ts walkIsStale). It
 * opens the walk screen on the draft. A strength draft is independent: its Resume stays in the
 * main card, the walk's in the card below, so both can show at once.
 *
 * On the inner screen the host passes `panes` (movePaneLayout, the gym day's rule): the plan (the
 * card, the walk, the extra, the desk break and the host's `planFooter`) in the left pane, Recent
 * sessions in the right, each scrolling on its own. On the cover it's one column, as before.
 */
import { useEffect, useMemo, useReducer, useState, type ReactNode } from 'react';
import { sessionKind, weekOf } from '@nokaru/shared';
import { AppState, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { checkInReminderLine, useCheckInReminder } from '@/features/gyms/checkInReminder';
import { gymsCopy } from '@/features/gyms/copy';
import { findGym, gymRefLabel, listGyms, type GymRefLabel } from '@/features/gyms/data';
import { useHoursChipText } from '@/features/gyms/HoursChip';
import type { GymRow } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { Icon } from '@/ui/Icon';
import { RAIL_WIDTH } from '@/ui/NavRail';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { body, label, title } from '@/theme/type';
import { doneWorkingSets, type CountedSet } from './setCount';
import { copy, fmt, plural } from './copy';
import { EXTRA_MINUTES } from './extra';
import { listSessions, nextSequenceNo, useSessionsVersion } from './data';
import { isOpenDraft, loadDraft } from './draft';
import { GymChip, type Anchor } from './GymChip';
import { GymPicker } from './GymPicker';
import { PANE_GAP, PANE_PAD, paneLayout } from './paneLayout';
import { catchUpGymRekeys, gymForSession, pickForNextSession, saveTrip, tripToday, type GymPick } from './gymToday';
import { bonusWalkOffered, loadWalk, planWalk, walkGymNow, walkResumeState, type WalkResume } from './incline';
import type { WorkoutSessionRow } from './schema';
import { shortDate, weekLabel } from './plan';
import { profileToday, useProfileToday } from './profileDate';
import { getReadiness, holdRecheckDue, holdsIncrease, isCleared, localToday, setReadiness, useReadiness } from './readiness';
import { ReadinessFlow, WalkingCard } from './ReadinessGate';
import { repeatSourceOf, type RepeatSourceRef } from './repeat';
import { sessionsOn } from './reviewData';
import { Card, GYM_TARGET, GymButton, Muted, SectionLabel, UrgentLine } from './ui';

// Done working sets, as the review and History count them (setCount.ts): warm-ups don't count
const done = (s: { sets: readonly CountedSet[] }) => doneWorkingSets(s.sets);

/** A bonus walk (or its no-treadmill finisher): a session with cardio and no sets. */
const walkMinutes = (s: WorkoutSessionRow): number | null =>
  s.sets.length === 0 && s.cardio.length > 0 ? s.cardio.reduce((a, c) => a + c.minutes, 0) : null;

/**
 * The Recent sessions row for a session or a bonus walk. A repeat (gym-repeats.md) reads "Repeat ·
 * Session 7 · Dec 2 · 12 sets": its source's number and its own day; "Repeat · Dec 2 · 12 sets"
 * when the source isn't on this phone (§3: no number).
 */
export function recentRow(s: WorkoutSessionRow, source: RepeatSourceRef | null = null): string {
  const min = walkMinutes(s);
  if (min !== null) {
    const walk = s.cardio.some((c) => c.kind === 'incline_walk');
    return fmt(walk ? 'move.recent.walk' : 'move.recent.finisher', { date: shortDate(s.localDate), min });
  }
  const vars = { n: s.sequenceNo, date: shortDate(s.localDate), sets: done(s), setsWord: plural(done(s), 'set', 'sets') };
  if (sessionKind(s) === 'repeat') return source ? fmt('move.recent.repeat', { ...vars, n: source.sequenceNo }) : fmt('move.recent.repeat.unknown', vars);
  return fmt('move.recent.row', vars);
}

/** How often the card re-checks the date while it is open (a midnight rollover). */
export const MOVE_DATE_CHECK_MS = 60_000;

/**
 * The device-local date, re-checked when the app comes to the foreground and every minute.
 * Daily steps only (PM ruling: steps use the phone's days). The gym uses the profile's day
 * (useProfileToday in profileDate.ts), which is what Start's session uses.
 */
export function useDeviceToday(): string {
  const [today, setToday] = useState(() => localToday(clockNow()));
  useEffect(() => {
    const check = () => setToday(localToday(clockNow()));
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
    });
    const timer = setInterval(check, MOVE_DATE_CHECK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, []);
  return today;
}

/** How often a walk-in-progress line re-reads the clock (it shows whole minutes). */
export const WALK_CARD_TICK_MS = 15_000;

/**
 * The walk in progress (kv `gym.walk`) as Move and Today show it, or null. Re-read when
 * `refreshKey` changes (focus: the walk screen saved or discarded it), when the app comes back
 * to the foreground, and every WALK_CARD_TICK_MS while it runs unpaused.
 */
export function useWalkResume(refreshKey?: unknown): WalkResume | null {
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  // Explicit deps: the draft and the clock are read outside React state.
  const state = useMemo(
    () => walkResumeState(loadWalk(), clockNow()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey/tick are refresh keys
    [refreshKey, tick],
  );
  const live = state?.kind === 'running' && !state.paused;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') bump();
    });
    const timer = live ? setInterval(bump, WALK_CARD_TICK_MS) : null;
    return () => {
      sub.remove();
      if (timer) clearInterval(timer);
    };
  }, [live]);
  return state;
}

/** The walk-in-progress line (Move's card, Today's line): the same words in both places. */
export function walkResumeLine(w: WalkResume): string {
  if (w.kind === 'stale') return fmt('move.walk.stale', { date: shortDate(w.localDate) });
  if (w.kind === 'rate') return fmt('move.walk.rate', { min: w.min });
  return fmt(w.paused ? 'move.walk.resume.paused' : 'move.walk.resume', { min: w.leftMin });
}

/**
 * session.gym.trip, split once at " · " into the line and its action ("End trip"), before
 * {gym} and {date} are filled (a name with " · " in it stays whole).
 */
export const TRIP_COPY = (() => {
  const [line, action] = copy['session.gym.trip'].split(' · ');
  return { line, action };
})();

/** A session's gym in words (brief §6.2): its name, "No gym set", or "A gym you removed". */
export function gymLabelText(l: GymRefLabel): string {
  if (l.kind === 'live') return l.name;
  return l.kind === 'removed' ? gymsCopy['gyms.deleted.label'] : gymsCopy['gyms.none.label'];
}

/** The chip's words for a gym: "At {gym}", plus today's hours when known. */
export function chipWords(gym: Pick<GymRow, 'name'> | null, hours: string | null, fallback: string): string {
  if (!gym) return fallback;
  const at = fmt('session.gym.chip', { gym: gym.name });
  return hours ? `${at} · ${hours}` : at;
}

/**
 * The next session and its gym, as the Move card shows them (and the Today card, read-only):
 * the session number, whether a draft is open (Resume), the live gyms, the gym the session is
 * or would be at for `today` (the open draft's, else gymForSession: a "This session" pick,
 * trip, default or most recent), the active trip, and the chip's words. Re-read when the
 * sessions change, a gym is picked, or `refreshKey` changes.
 */
export function useNextSessionGym(db: Db, today: string, refreshKey?: unknown) {
  const version = useSessionsVersion();
  const choiceId = useGymChoice((s) => s.gymClientId);
  const choiceDate = useGymChoice((s) => s.forDate);
  // A picker choice: bumps the reads below (the trip is in device storage, not a store).
  const [gymTick, bumpGym] = useReducer((n: number) => n + 1, 0);
  // Fallback for a gym re-key whose follow-up is still pending (the root layout normally
  // catches up before any screen renders): outside render, then re-read the draft and trip.
  useEffect(() => {
    if (catchUpGymRekeys(db)) bumpGym();
  }, [db]);
  // Explicit deps: the React Compiler would otherwise memoize these reads on `db` alone.
  const { next, draft, gyms, gym, sessionGymLabel, trip } = useMemo(() => {
    const d = loadDraft();
    const n = nextSequenceNo(db);
    const all = listGyms(db);
    const open = isOpenDraft(d, n);
    return {
      next: n,
      draft: d,
      gyms: all,
      gym: open ? findGym(db, d.gymClientId) : gymForSession(db, today),
      sessionGymLabel: open && d.gymClientId ? gymLabelText(gymRefLabel(db, d.gymClientId)) : null,
      trip: tripToday(all, today),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey/gymTick/choice are refresh keys
  }, [db, version, refreshKey, gymTick, choiceId, choiceDate, today]);
  const resuming = isOpenDraft(draft, next);
  const hours = useHoursChipText(gym);
  let chipText: string;
  if (resuming) chipText = gym ? chipWords(gym, hours, '') : (sessionGymLabel ?? gymsCopy['gyms.none.label']);
  else chipText = chipWords(gym, hours, gyms.length === 0 ? copy['session.gym.none'] : gymsCopy['gyms.none.label']);
  return { next, draft, resuming, gyms, gym, trip, chipText, version, bumpGym };
}

export function MoveSummary({
  db,
  onStart,
  onPlan,
  onAddGym,
  onWalk,
  onExtra,
  onBreak,
  refreshKey,
  focused = true,
  panes,
  planFooter,
}: {
  db: Db;
  onStart: () => void;
  /** "See the plan" beside Start (4a): open the plan preview. No button without it. */
  onPlan?: () => void;
  /** The bonus incline walk card (from week 5): open the walk. No card without it. */
  onWalk?: () => void;
  /** "+ Add a gym" in the picker: open Add a gym (the picker reopens on return). */
  onAddGym?: () => void;
  /**
   * The optional core and stretch extra (gym-extras.md §1): its entry on a day with no gym session
   * (extraOffered). No entry without it.
   */
  onExtra?: () => void;
  /**
   * The desk break (gym-extras.md §2): its entry on every day, whatever the session or the readiness
   * check (it's a walk, never logged). No entry without it.
   */
  onBreak?: () => void;
  /** Changes when the host regains focus, so an unfinished draft (Resume) is re-read. */
  refreshKey?: unknown;
  /** Whether the host is the focused screen (the picker reopens after Add a gym only then). */
  focused?: boolean;
  /**
   * Two panes (the inner screen, movePaneLayout): the plan on the left, the sessions pane
   * `listWidth` wide on the right, each its own scroll ending `bottomInset` above the screen's
   * bottom. Without it, one column the host scrolls (the cover).
   */
  panes?: { listWidth: number; bottomInset: number } | null;
  /** Under the plan's entries, above the history (Move's "Start a workout"), in one column or two panes. */
  planFooter?: ReactNode;
}) {
  const { t } = useTheme();
  const readiness = useReadiness();
  const today = useProfileToday();
  const { next, draft, resuming, gyms, gym, trip, chipText, version, bumpGym } = useNextSessionGym(db, today, refreshKey);
  const recent = useMemo(
    () => listSessions(db, 3).map((s) => ({ s, gym: gymLabelText(gymRefLabel(db, s.gymId, s.gymClientId)), source: repeatSourceOf(db, s) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey are refresh keys
    [db, version, refreshKey],
  );
  // Opt-in (Settings › Gym): how you check in at the session's gym (brief §1.8).
  const reminderOn = useCheckInReminder();
  const reminder = reminderOn ? checkInReminderLine(gym) : null;
  const walk = useWalkResume(refreshKey);
  // The walk's minutes at the gym a session would be at (the state's, with no treadmill there).
  const bonus = useMemo(() => {
    if (!onWalk || !bonusWalkOffered(weekOf(next).planWeek, db)) return null;
    // The same gym as the walk screen (walkGymNow): an open session's gym wins.
    const p = planWalk(db, { sequenceNo: next, equipment: walkGymNow(db).equipment });
    return p.at.kind === 'walk' ? { min: p.at.durationMin } : { min: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey are refresh keys (a saved walk, a pain answer)
  }, [db, next, gym, onWalk, version, refreshKey]);

  // A day with no gym session: none open (Resume) and no strength session saved on the profile's day.
  const strengthToday = useMemo(
    () => sessionsOn(db, today).some((s) => s.sets.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey are refresh keys (a session saved)
    [db, today, version, refreshKey],
  );

  const [picker, setPicker] = useState<{ open: boolean; ask: string | null }>({ open: false, ask: null });
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  // Back from + Add a gym: the picker is open on the gym just added, until it closes.
  const ret = useGymPickerReturn();
  const returned = focused && ret.host === 'move' ? ret.added : null;
  // Back without saving a gym (focus returns and nothing was added): the wait is dropped.
  useEffect(() => {
    if (!focused) return;
    const r = useGymPickerReturn.getState();
    if (r.host === 'move' && r.added === null) r.clear();
  }, [focused]);
  const closePicker = () => {
    setPicker({ open: false, ask: null });
    if (useGymPickerReturn.getState().host === 'move') useGymPickerReturn.getState().clear();
  };

  const pick = (p: GymPick) => {
    pickForNextSession(p, today);
    closePicker();
    bumpGym();
  };
  const addGym = () => {
    closePicker();
    useGymPickerReturn.getState().start('move');
    onAddGym?.();
  };
  const endTrip = () => {
    saveTrip(null);
    bumpGym();
  };

  // "Recheck how you feel": the same questions and flow as the gym day's readiness check. A recheck
  // stores new answers dated today (readiness.ts), so one that no longer holds increases lifts the
  // hold from the next session on; a held one keeps it and restarts the 14 days.
  const [recheckOpen, setRecheckOpen] = useState(false);
  const [lifted, setLifted] = useState(false);
  const recheckDone = () => {
    setRecheckOpen(false);
    const after = getReadiness();
    setLifted(after !== null && isCleared(after) && !holdsIncrease(after));
  };

  let main;
  if (!readiness) {
    main = (
      <>
        <Text style={[body, { color: t.text }]}>{copy['move.empty.noPlan']}</Text>
        <GymButton testID="move-start" primary label={copy['move.empty.noPlan.cta']} onPress={onStart} />
      </>
    );
  } else if (!isCleared(readiness)) {
    // Held: no Start. The user can confirm they've checked, which unlocks the plan directly.
    main = (
      <>
        <Text testID="move-held" style={[body, { color: t.text }]}>
          {copy['move.empty.held']}
        </Text>
        {readiness.tier === 'hold' ? <UrgentLine /> : null}
        {readiness.tier === 'refer' ? <WalkingCard /> : null}
        <GymButton
          testID="move-held-cleared"
          label={copy['move.held.cleared']}
          onPress={() => setReadiness({ ...readiness, cleared: true, date: profileToday() })}
        />
      </>
    );
  } else {
    main = (
      <>
        <Text testID="move-next" style={[title, { color: t.text }]}>
          {fmt('move.next.card', { n: next, w: weekLabel(next) })}
        </Text>
        <GymChip
          text={chipText}
          onPress={resuming ? undefined : () => setPicker({ open: true, ask: null })}
          onAnchor={setAnchor}
        />
        {reminder ? <Muted testID="checkin-reminder">{reminder}</Muted> : null}
        {trip && !resuming ? <TripLine name={trip.gym.name} until={trip.trip.until} onEnd={endTrip} /> : null}
        <GymButton
          testID="move-start"
          primary
          label={
            resuming
              ? draft?.repeat
                ? fmt('move.resume.repeat', { n: draft.repeat.sequenceNo })
                : fmt('move.resume', { n: next })
              : copy['move.start']
          }
          onPress={onStart}
        />
        {/* The plan before Start (4a); Start stays one tap. Not while a session is open: Resume
            goes straight to the gym day, which is the plan. */}
        {onPlan && !resuming ? <GymButton testID="move-see-plan" label={copy['move.seePlan']} onPress={onPlan} /> : null}
        {/* The answers that hold increases are 14+ days old: a quiet link under the buttons (Start
            stays where it was), never a modal or a notification. */}
        {holdRecheckDue(readiness, today) ? (
          <Pressable
            testID="move-recheck"
            accessibilityRole="button"
            accessibilityLabel={copy['move.recheck.a11y']}
            onPress={() => setRecheckOpen(true)}
            style={{ minHeight: GYM_TARGET, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: 4 }}
          >
            <Text style={[label, { color: t.text, textDecorationLine: 'underline' }]}>{copy['move.recheck']}</Text>
          </Pressable>
        ) : null}
        {lifted && !holdsIncrease(readiness) ? <Muted testID="move-recheck-lifted">{copy['move.recheck.lifted']}</Muted> : null}
      </>
    );
  }

  const cleared = readiness !== null && isCleared(readiness);
  // The plan: the next session (Start or Resume) with its gym, then the start-list entries.
  const plan = (
    <>
      <Card active>{main}</Card>
      {onWalk && walk ? (
        <WalkCard testID="move-walk-resume" text={walkResumeLine(walk)} active onPress={onWalk} />
      ) : cleared && bonus !== null && onWalk ? (
        <WalkCard
          testID="move-bonus"
          // No treadmill at this gym: the walk is the finisher, so no incline-walk minutes (QA #78).
          text={bonus.min === null ? copy['gym.today.bonus.finisher'] : fmt('gym.today.bonus', { min: bonus.min })}
          onPress={onWalk}
        />
      ) : null}
      {onExtra && extraOffered({ cleared, resuming, strengthToday }) ? (
        <WalkCard
          testID="move-extra"
          icon="self_improvement"
          text={fmt('extra.row', { min: EXTRA_MINUTES })}
          accessibilityLabel={fmt('extra.row.a11y', { min: EXTRA_MINUTES })}
          onPress={onExtra}
        />
      ) : null}
      {/* Every day, under the walk and the extra: neither a session nor the readiness check hides it
          (a walk; the held result itself says everyday movement works now). */}
      {onBreak ? (
        <WalkCard testID="move-break" text={copy['break.row']} accessibilityLabel={copy['break.row.a11y']} onPress={onBreak} />
      ) : null}
    </>
  );
  const sessions = (
    <>
      <SectionLabel>{copy['move.recent']}</SectionLabel>
      {recent.length === 0 ? (
        <Muted>{copy['move.sessions.empty']}</Muted>
      ) : (
        recent.map(({ s, gym: gymText, source }) => (
          <View key={s.clientId} testID="move-recent-row" style={{ gap: 2 }}>
            <Text style={[body, { color: t.text }]}>{recentRow(s, source)}</Text>
            <Muted testID="move-recent-gym">{gymText}</Muted>
          </View>
        ))
      )}
    </>
  );
  const overlays = (
    <>
      {/* A Modal is its own window: its own SafeAreaProvider measures that window's insets, so the
          check's title clears the status bar (the outer provider's insets read 0 in here). */}
      <Modal visible={recheckOpen} animationType="slide" onRequestClose={() => setRecheckOpen(false)}>
        <SafeAreaProvider>
          <ReadinessFlow onDone={recheckDone} onExit={() => setRecheckOpen(false)} />
        </SafeAreaProvider>
      </Modal>
      <GymPicker
        open={picker.open || returned !== null}
        ask={returned ?? picker.ask}
        onClose={closePicker}
        gyms={gyms}
        selected={gym?.clientId ?? null}
        today={today}
        anchor={anchor}
        onPick={pick}
        onAdd={addGym}
      />
    </>
  );

  if (panes) {
    // The inner screen (movePaneLayout): the plan on the left, the sessions on the right, each
    // scrolling on its own and ending above the navigation bar.
    return (
      <View testID="move-summary" style={{ flex: 1 }}>
        <View testID="move-panes" style={{ flex: 1, flexDirection: 'row', gap: PANE_GAP, paddingHorizontal: PANE_PAD }}>
          <ScrollView
            testID="move-plan-pane"
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingTop: 12, gap: 12, paddingBottom: MOVE_PANE_BOTTOM + panes.bottomInset }}
          >
            {plan}
            {planFooter}
          </ScrollView>
          <ScrollView
            testID="move-sessions-pane"
            style={{ width: panes.listWidth, flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={{ paddingTop: 12, gap: 12, paddingBottom: MOVE_PANE_BOTTOM + panes.bottomInset }}
          >
            {sessions}
          </ScrollView>
        </View>
        {overlays}
      </View>
    );
  }
  return (
    <View style={{ gap: 12 }} testID="move-summary">
      {plan}
      {/* The cover too: the host's entry (Start a workout) above the history, never under its heading (UX deep dive #6) */}
      {planFooter}
      {sessions}
      {overlays}
    </View>
  );
}

/** Room under each Move pane's last item, above the navigation bar's inset. */
const MOVE_PANE_BOTTOM = 20;

/**
 * One column or two panes for the Move tab: the gym day's rule (paneLayout), on the width the tab
 * actually has. At WIDE_BREAKPOINT and up the nav rail takes RAIL_WIDTH on the left, so the tab is
 * that much narrower than the window: 752 dp at the default Display size leaves 664 (two panes),
 * and 564 at "Larger" has no rail (two panes); the 360 dp cover is one column.
 */
export function movePaneLayout(windowWidth: number): { wide: boolean; listWidth: number } {
  return paneLayout(windowWidth >= WIDE_BREAKPOINT ? windowWidth - RAIL_WIDTH : windowWidth);
}

/**
 * Whether Move offers the core and stretch extra: on a day with no gym session, which is no session
 * open (Resume) and no strength session (one with sets) saved on the profile's day. The app has no
 * weekday schedule, so "a plan session today" is one done today. Only once the readiness check is
 * cleared, as the bonus walk.
 */
export function extraOffered({ cleared, resuming, strengthToday }: { cleared: boolean; resuming: boolean; strengthToday: boolean }): boolean {
  return cleared && !resuming && !strengthToday;
}

/**
 * The walk card: the bonus offer ("Optional: incline walk · ~{min} min"), or the walk in
 * progress (`active`: outlined, and its words say Resume, so state isn't colour alone). The
 * whole card opens the walk.
 */
function WalkCard({
  testID,
  text,
  active = false,
  onPress,
  icon = 'directions_walk',
  accessibilityLabel,
}: {
  testID: string;
  text: string;
  active?: boolean;
  onPress: () => void;
  icon?: string;
  accessibilityLabel?: string;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? text}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        borderRadius: radii.lg,
        padding: 16,
        backgroundColor: t.surface,
        borderWidth: active ? 2 : 0,
        borderColor: t.accent,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} color={t.accent} />
      <Text style={[body, { color: t.text, flex: 1 }]}>{text}</Text>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

/** "Using {gym} until {date}" with its End trip button (session.gym.trip, split at " · "). */
function TripLine({ name, until, onEnd }: { name: string; until: string; onEnd: () => void }) {
  const { t } = useTheme();
  const { line: template, action } = TRIP_COPY;
  const line = template.replace('{gym}', () => name).replace('{date}', () => shortDate(until));
  return (
    <View testID="gym-trip" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
      <Text style={[label, { color: t.text, flexShrink: 1 }]}>{line}</Text>
      <Pressable
        testID="gym-trip-end"
        accessibilityRole="button"
        onPress={onEnd}
        style={{ minHeight: GYM_TARGET, justifyContent: 'center', paddingHorizontal: 4 }}
      >
        <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{action}</Text>
      </Pressable>
    </View>
  );
}
