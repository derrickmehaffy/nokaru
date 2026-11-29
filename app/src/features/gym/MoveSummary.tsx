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
 */
import { useEffect, useMemo, useReducer, useState } from 'react';
import { weekOf } from '@nokaru/shared';
import { AppState, Pressable, Text, View } from 'react-native';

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
import { body, label, title } from '@/theme/type';
import { copy, fmt, plural } from './copy';
import { listSessions, nextSequenceNo, useSessionsVersion } from './data';
import { loadDraft } from './draft';
import { GymChip, type Anchor } from './GymChip';
import { GymPicker } from './GymPicker';
import { catchUpGymRekeys, gymForSession, pickForNextSession, saveTrip, tripToday, type GymPick } from './gymToday';
import { bonusWalkOffered, planWalk, walkGymNow } from './incline';
import type { WorkoutSessionRow } from './schema';
import { shortDate, weekLabel } from './plan';
import { isCleared, localToday, setReadiness, useReadiness } from './readiness';
import { WalkingCard } from './ReadinessGate';
import { Card, GYM_TARGET, GymButton, Muted, SectionLabel, UrgentLine } from './ui';

const done = (s: { sets: readonly { done?: boolean }[] }) => s.sets.filter((x) => x.done).length;

/** A bonus walk (or its no-treadmill finisher): a session with cardio and no sets. */
const walkMinutes = (s: WorkoutSessionRow): number | null =>
  s.sets.length === 0 && s.cardio.length > 0 ? s.cardio.reduce((a, c) => a + c.minutes, 0) : null;

/** The Recent sessions row for a session or a bonus walk. */
function recentRow(s: WorkoutSessionRow): string {
  const min = walkMinutes(s);
  if (min !== null) {
    const walk = s.cardio.some((c) => c.kind === 'incline_walk');
    return fmt(walk ? 'move.recent.walk' : 'move.recent.finisher', { date: shortDate(s.localDate), min });
  }
  return fmt('move.recent.row', { n: s.sequenceNo, date: shortDate(s.localDate), sets: done(s), setsWord: plural(done(s), 'set', 'sets') });
}

/** How often the card re-checks the date while it is open (a midnight rollover). */
export const MOVE_DATE_CHECK_MS = 60_000;

/**
 * The device-local date (what Start's session uses), re-checked when the app comes to the
 * foreground and every minute, like Today's date. After midnight the chip then reads the
 * new day's pick and trip, matching what Start will use.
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
    const open = d !== null && d.sequenceNo >= n;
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
  const resuming = draft !== null && draft.sequenceNo >= next;
  const hours = useHoursChipText(gym);
  let chipText: string;
  if (resuming) chipText = gym ? chipWords(gym, hours, '') : (sessionGymLabel ?? gymsCopy['gyms.none.label']);
  else chipText = chipWords(gym, hours, gyms.length === 0 ? copy['session.gym.none'] : gymsCopy['gyms.none.label']);
  return { next, draft, resuming, gyms, gym, trip, chipText, version, bumpGym };
}

export function MoveSummary({
  db,
  onStart,
  onAddGym,
  onWalk,
  refreshKey,
  focused = true,
}: {
  db: Db;
  onStart: () => void;
  /** The bonus incline walk card (from week 5): open the walk. No card without it. */
  onWalk?: () => void;
  /** "+ Add a gym" in the picker: open Add a gym (the picker reopens on return). */
  onAddGym?: () => void;
  /** Changes when the host regains focus, so an unfinished draft (Resume) is re-read. */
  refreshKey?: unknown;
  /** Whether the host is the focused screen (the picker reopens after Add a gym only then). */
  focused?: boolean;
}) {
  const { t } = useTheme();
  const readiness = useReadiness();
  const today = useDeviceToday();
  const { next, resuming, gyms, gym, trip, chipText, version, bumpGym } = useNextSessionGym(db, today, refreshKey);
  const recent = useMemo(
    () => listSessions(db, 3).map((s) => ({ s, gym: gymLabelText(gymRefLabel(db, s.gymId, s.gymClientId)) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey are refresh keys
    [db, version, refreshKey],
  );
  // Opt-in (Settings › Gym): how you check in at the session's gym (brief §1.8).
  const reminderOn = useCheckInReminder();
  const reminder = reminderOn ? checkInReminderLine(gym) : null;
  // The walk's minutes at the gym a session would be at (the state's, with no treadmill there).
  const bonus = useMemo(() => {
    if (!onWalk || !bonusWalkOffered(weekOf(next).planWeek, db)) return null;
    // The same gym as the walk screen (walkGymNow): an open session's gym wins.
    const p = planWalk(db, { sequenceNo: next, equipment: walkGymNow(db).equipment });
    return p.at.kind === 'walk' ? { min: p.at.durationMin } : { min: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey are refresh keys (a saved walk, a pain answer)
  }, [db, next, gym, onWalk, version, refreshKey]);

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
          onPress={() => setReadiness({ ...readiness, cleared: true, date: localToday() })}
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
          label={resuming ? fmt('move.resume', { n: next }) : copy['move.start']}
          onPress={onStart}
        />
      </>
    );
  }

  const cleared = readiness !== null && isCleared(readiness);
  return (
    <View style={{ gap: 12 }} testID="move-summary">
      <Card active>{main}</Card>
      {cleared && bonus !== null && onWalk ? <BonusCard min={bonus.min} onPress={onWalk} /> : null}
      <SectionLabel>{copy['move.recent']}</SectionLabel>
      {recent.length === 0 ? (
        <Muted>{copy['move.sessions.empty']}</Muted>
      ) : (
        recent.map(({ s, gym: gymText }) => (
          <View key={s.clientId} testID="move-recent-row" style={{ gap: 2 }}>
            <Text style={[body, { color: t.text }]}>{recentRow(s)}</Text>
            <Muted testID="move-recent-gym">{gymText}</Muted>
          </View>
        ))
      )}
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
    </View>
  );
}

/** "Optional: incline walk · ~{min} min": the whole card opens the walk. */
function BonusCard({ min, onPress }: { min: number | null; onPress: () => void }) {
  const { t } = useTheme();
  // No treadmill at this gym: the walk is the finisher, so no incline-walk minutes (QA #78).
  const text = min === null ? copy['gym.today.bonus.finisher'] : fmt('gym.today.bonus', { min });
  return (
    <Pressable
      testID="move-bonus"
      accessibilityRole="button"
      accessibilityLabel={text}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        borderRadius: radii.lg,
        padding: 16,
        backgroundColor: t.surface,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name="directions_walk" color={t.accent} />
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
