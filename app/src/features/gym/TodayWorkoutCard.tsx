/**
 * The Today tab's workout card (the Main / Today-inner mockups' card, PM carry-in on PR 11).
 *
 * (4b, owner redesign) Once the readiness check is cleared and no session is open, it is the
 * "Next session" card, three lines and no boxed icon:
 *   1. "Session 4 · Week 2" (the plan preview's header words), one line;
 *   2. "Full body · Big-box gym ▾" (muted), the gym a small inline text button in its own 48 dp
 *      row (no vertical hitSlop, so it never overlaps lines 1 and 3) that opens the gym picker and
 *      never the card's tap;
 *   3. "6 lifts · ~50 min · Leg press 95 · Chest press 60 lb · +4", from the plan preview (the
 *      same draft Start creates, and the same estimate as the gym day); the unit once, after the
 *      last weight shown (PM). It names what fits, by measuring each candidate in a hidden row
 *      (fitLine). Above 1.3× text, only "6 lifts · ~50 min".
 * The whole card opens the preview (`onPlan`), the chevron centred. It speaks as one label, and
 * the gym button as its own.
 *
 * Resume (with that session's gym, read-only) opens the session itself (`onResume`, the gym day),
 * not Move: Move only had a second Resume (UI/UX deep dive #1). Before the readiness check / while
 * the plan is held, it opens Move, the Move card's way in. A bonus walk in progress adds
 * Move's walk line (`move.walk.*`, walkResumeLine) in every state.
 *
 * The recovery hint (P11) adds one line and its text buttons under line 3 when a plan session is
 * next (RecoveryLine.tsx): Go lighter today, Why? (the screen's sheet, onRecoveryWhy), Not today.
 *
 * Dates: the profile's day (useProfileToday), like the gym day and the preview.
 */
import { exerciseLoad, type WeightUnit } from '@nokaru/shared';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

import type { Db } from '@/data/db';
import { useRecoveryHint } from '@/features/health/recovery/hint';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt, liftWord } from './copy';
import { lighterChanges, parseWeight, possibleSlots } from './draft';
import type { Anchor } from './GymChip';
import { GymPicker } from './GymPicker';
import { pickForNextSession, type GymPick } from './gymToday';
import { useNextSessionGym, useWalkResume, walkResumeLine } from './MoveSummary';
import { formatWeight, spokenWeight, weekLabel } from './plan';
import { draftOpen, estimateMinutes, previewPlan, zeroLoad, type Preview } from './preview';
import { RecoveryLine, recoveryLineShows, recoveryLineText, workingSetDoneOn, type ShownHint } from './RecoveryLine';
import { dismissToday, setLighterToday, useRecoveryDay } from './recoveryDay';
import { exerciseInfo } from './library';
import { useProfileToday } from './profileDate';
import { holdsIncrease, isCleared, useReadiness } from './readiness';
import { MIN_TARGET } from './ui';
import { LABEL_CHAR_DP, MEASURE_WIDTH } from './lineFit';

/** Lifts named on line 3 before "+N" (the owner's mock: two). */
export const NAMED_LIFTS = 2;
/** Above this text scale line 3 keeps only "K lifts · ~X min" (PM). */
export const NAMES_MAX_FONT_SCALE = 1.3;

export interface NextLine {
  /** "Session 4 · Week 2", "Session 1 · Week 1" (the gym day's header words, without week 1's "Easy start"). */
  title: string;
  /** "6 lifts · ~50 min" */
  summary: string;
  /** "Leg press 95", "Chest press 60" (at most NAMED_LIFTS); a lift with no starting weight is its name. */
  names: string[];
  /** Each name's weight unit, null for a name without a weight (lineWith adds it once, after the weights). */
  units: (WeightUnit | null)[];
  /** The lifts possible at this gym (the "6" of "6 lifts"). */
  lifts: number;
  /** The whole of line 3 with every name in `names`: "6 lifts · ~50 min · Leg press 95 · Chest press 60 lb · +4". */
  line: string;
  /** Line 3 as a screen reader says it ("6 lifts, about 50 minutes. Leg press 95 pounds, …"). */
  said: string;
}

/**
 * The next session's lines, from the plan preview: its session, its estimate, and the starting
 * weight of its first lifts in the day's order (a loaded lift's number; assisted, bodyweight,
 * band and a first time are named without one).
 */
export function nextLine({ draft }: Preview): NextLine {
  const n = draft.sequenceNo;
  // Always "Session N · Week W" (PM): week 1's "· Easy start" would be the first words cut at large text.
  const title = fmt('gym.header', { n, w: weekLabel(n) });
  const slots = possibleSlots(draft);
  const min = estimateMinutes(draft);
  const summary = fmt('today.next.line', { n: slots.length, liftWord: liftWord(slots.length), min });
  // A loaded lift at 0 isn't named ("Goblet squat 0", QA on #266): it counts in "+N" instead.
  const nameable = slots.filter((slot) => !zeroLoad(draft.exercises[slot], draft.exercises[slot].exercise ?? slot));
  const named = nameable.slice(0, NAMED_LIFTS).map((slot) => {
    const x = draft.exercises[slot];
    const variantId = x.exercise ?? slot;
    const info = exerciseInfo(variantId)?.name ?? variantId;
    const weighted = exerciseLoad(variantId) === 'external' && x.weightText.trim() !== '';
    if (!weighted) return { shown: info, said: info, unit: null };
    const w = parseWeight(x.weightText);
    return { shown: `${info} ${formatWeight(w)}`, said: `${info} ${spokenWeight(w, x.unit)}`, unit: x.unit };
  });
  const rest = slots.length - named.length;
  const names = named.map((x) => x.shown);
  const units = named.map((x) => x.unit);
  const line = lineWith({ summary, names, units, lifts: slots.length }, names.length);
  const saidNames = named.map((x) => x.said).join(', ') + (rest > 0 ? `, ${fmt('today.next.more.a11y', { n: rest })}` : '');
  const said = [fmt('today.next.line.a11y', { n: slots.length, liftWord: liftWord(slots.length), min }), saidNames].filter(Boolean).join('. ');
  return { title, summary, names, units, lifts: slots.length, line, said };
}

/**
 * Line 3 naming the first `k` lifts, the rest as "+N". The unit is said once, after the last
 * weight shown ("Leg press 95 · Chest press 60 lb"); with none shown, no unit. Mixed units (a
 * lift in kg beside one in lb) keep each weight's own unit, so no number is misread.
 */
export function lineWith(n: Pick<NextLine, 'summary' | 'names' | 'units' | 'lifts'>, k: number, withUnit = true): string {
  const units = withUnit ? n.units.slice(0, k) : [];
  const weighted = units.flatMap((u, i) => (u ? [i] : []));
  const mixed = new Set(weighted.map((i) => units[i])).size > 1;
  const last = weighted[weighted.length - 1];
  const shown = n.names.slice(0, k).map((name, i) => (units[i] && (mixed || i === last) ? `${name} ${units[i]}` : name));
  const rest = n.lifts - shown.length;
  return [n.summary, ...shown, ...(rest > 0 ? [fmt('today.next.more', { n: rest })] : [])].join(' · ');
}

// The estimate and the measuring row's width (lineFit.ts, shared with the gym card's "Last time").
export { LABEL_CHAR_DP, MEASURE_WIDTH };

/**
 * Line 3's candidates, in fit order (PM): for each count of names, most first, the names with
 * the unit ("… · Leg press 92.5 kg · +5"), then the same names without it ("… · Leg press 92.5 ·
 * +5"); the unit goes before a name does. Mixed units never drop theirs (a bare number could be
 * misread). "K lifts · ~X min" (the summary), the last resort, isn't one of them.
 */
export function fitCandidates(n: NextLine): string[] {
  const shownUnits = (k: number) => new Set(n.units.slice(0, k).filter((u) => u !== null));
  const out: string[] = [];
  for (let k = n.names.length; k > 0; k--) {
    const line = lineWith(n, k);
    out.push(line);
    const bare = lineWith(n, k, false);
    if (bare !== line && shownUnits(k).size === 1) out.push(bare);
  }
  return out;
}

/**
 * Line 3 for the room it has (dp, the line's own width), so "+N" is never cut off: the first of
 * fitCandidates that fits whole, else the summary. `measured` gives each candidate's laid-out
 * width (dp, at the current text size); until every candidate is measured, the first frame uses
 * the LABEL_CHAR_DP estimate. Unmeasured room: all of them.
 */
export function fitLine(n: NextLine, roomDp: number | null, fontScale = 1, measured?: (line: string) => number | undefined): string {
  if (roomDp === null) return n.line;
  const lines = fitCandidates(n);
  const widths = measured ? lines.map(measured) : [];
  const exact = measured !== undefined && widths.every((w) => w !== undefined);
  const width = (line: string, i: number) => (exact ? (widths[i] as number) : line.length * LABEL_CHAR_DP * fontScale);
  return lines.find((line, i) => width(line, i) <= roomDp) ?? n.summary;
}

export function TodayWorkoutCard({
  db,
  onOpen,
  onResume,
  onPlan,
  onAddGym,
  onRecoveryWhy,
  refreshKey,
}: {
  db: Db;
  /** Opens Move (the readiness check, a held plan; Resume too without `onResume`). */
  onOpen: () => void;
  /** Resume: opens the session in progress (the gym day). */
  onResume?: () => void;
  /** Opens the plan preview (`/gym/plan`). Without it the next-session card opens Move too. */
  onPlan?: () => void;
  /** "+ Add a gym" in the picker. */
  onAddGym?: () => void;
  /** The recovery hint's "Why?": the screen opens RecoveryInfoSheet at its own level (COMMON §3). */
  onRecoveryWhy?: (hint: ShownHint) => void;
  refreshKey?: unknown;
}) {
  const { t } = useTheme();
  const { fontScale } = useWindowDimensions();
  const readiness = useReadiness();
  const today = useProfileToday();
  const { next, gym, gyms, resuming, chipText, version, bumpGym } = useNextSessionGym(db, today, refreshKey);
  const cleared = readiness !== null && isCleared(readiness);
  const walkState = useWalkResume(refreshKey);
  const walk = walkState ? walkResumeLine(walkState) : null;
  const upcoming = cleared && !resuming;
  // The recovery hint (P11), by the profile's date, and today's choices for it.
  const recoveryHint = useRecoveryHint(today);
  const recoveryDay = useRecoveryDay(today);
  const doneToday = useMemo(
    () => workingSetDoneOn(db, today),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey are refresh keys
    [db, today, version, refreshKey],
  );

  // The plan preview, re-run for a pick, a saved session, a new day, a readiness answer or Go lighter.
  const preview = useMemo(
    () => (upcoming && !draftOpen(db) ? previewPlan(db) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey/gym/today/readiness/lighter are refresh keys
    [db, upcoming, version, refreshKey, gym?.clientId, today, readiness, recoveryDay.lighter],
  );

  const [picker, setPicker] = useState(false);
  // Line 3's width, so it names only the lifts that fit (and "+N" is never cut).
  const [room, setRoom] = useState<number | null>(null);
  // Each candidate's measured width, keyed by text size and words (a new size re-measures).
  const [widths, setWidths] = useState<Record<string, number>>({});
  const measureKey = (line: string) => `${fontScale}|${line}`;
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  const gymRef = useRef<ComponentRef<typeof View>>(null);
  const measure = () =>
    gymRef.current?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      if (Number.isFinite(x) && Number.isFinite(y)) setAnchor({ x: x + w / 2, y: y + h + 4 });
    });
  const choose = (p: GymPick) => {
    pickForNextSession(p, today);
    setPicker(false);
    bumpGym();
  };

  const card = (pressed: boolean) => ({
    minHeight: MIN_TARGET,
    borderRadius: radii.lg,
    padding: 16,
    backgroundColor: t.surface,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    opacity: pressed ? 0.85 : 1,
  });
  const chevron = <Icon name="chevron_right" color={t.muted} />;
  const walkLine = walk ? (
    <Text testID="today-walk" style={[label, { color: t.text }]}>
      {walk}
    </Text>
  ) : null;

  if (preview) {
    const n = nextLine(preview);
    const names = fontScale <= NAMES_MAX_FONT_SCALE;
    const candidates = names ? fitCandidates(n) : [];
    const gymWords = gym ? gym.name : chipText;
    // The recovery hint's line: a plan session is next, nothing is done today, and lighter would change it.
    const recovery = recoveryLineShows({
      hint: recoveryHint,
      notToday: recoveryDay.notToday,
      workingSetDone: doneToday,
      lighterChanges: lighterChanges(preview.draft),
      startLight: holdsIncrease(readiness),
    });
    const lighter = preview.draft.lighter === true;
    const spoken = [
      fmt('today.next.a11y', { title: n.title }),
      copy['today.next.kind'],
      n.said,
      recovery ? recoveryLineText(recovery, lighter) : null,
      walk,
    ]
      .filter(Boolean)
      .join('. ');
    return (
      <>
        <Pressable
          testID="today-workout"
          accessibilityRole="button"
          accessibilityLabel={spoken}
          onPress={onPlan ?? onOpen}
          style={({ pressed }) => card(pressed)}
        >
          <View style={{ flex: 1, gap: 4 }}>
            <Text testID="today-next-title" numberOfLines={1} style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {n.title}
            </Text>
            {/* One line at normal text, the gym's name cut first; at large text the gym takes its own line. */}
            <View
              testID="today-gym-row"
              style={{ flexDirection: 'row', flexWrap: names ? 'nowrap' : 'wrap', alignItems: 'center', columnGap: 4, minHeight: MIN_TARGET }}
            >
              <Text style={[label, { color: t.muted, flexShrink: 0 }]}>{`${copy['today.next.kind']} ·`}</Text>
              <Pressable
                ref={gymRef}
                testID="today-gym"
                accessibilityRole="button"
                accessibilityLabel={chipText}
                accessibilityHint={copy['today.next.gym.hint']}
                hitSlop={GYM_HIT_SLOP}
                onLayout={measure}
                onPress={() => {
                  measure();
                  setPicker(true);
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexShrink: 1,
                  minHeight: MIN_TARGET,
                  paddingVertical: GYM_ROW_PADDING,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text testID="today-gym-text" numberOfLines={1} style={[label, { color: t.muted, fontFamily: fonts.body600, flexShrink: 1 }]}>
                  {gymWords}
                </Text>
                <Icon name="expand_more" size={18} color={t.muted} />
              </Pressable>
            </View>
            <Text
              testID="today-next-line"
              numberOfLines={1}
              onLayout={(e) => setRoom(e.nativeEvent.layout.width)}
              style={[label, { color: t.text, alignSelf: 'stretch' }]}
            >
              {names ? fitLine(n, room, fontScale, (line) => widths[measureKey(line)]) : n.summary}
            </Text>
            {/* Line 3's candidates laid out uncut and unseen, to read their widths: never shown,
                touched or spoken. Their widths don't depend on the line shown, so no loop. */}
            {candidates.length > 0 ? (
              <View
                testID="today-next-measure"
                pointerEvents="none"
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                style={{ position: 'absolute', left: 0, top: 0, width: MEASURE_WIDTH, opacity: 0, alignItems: 'flex-start' }}
              >
                {candidates.map((line, i) => (
                  <Text
                    key={measureKey(line)}
                    testID={`today-next-measure-${i}`}
                    numberOfLines={1}
                    onLayout={(e) => {
                      const w = e.nativeEvent.layout.width;
                      setWidths((was) => (was[measureKey(line)] === w ? was : { ...was, [measureKey(line)]: w }));
                    }}
                    style={[label, { color: t.text }]}
                  >
                    {line}
                  </Text>
                ))}
              </View>
            ) : null}
            {/* The recovery hint (P11): its own buttons, like the gym's; its sheet is the screen's. */}
            {recovery ? (
              <RecoveryLine
                hint={recovery}
                lighter={lighter}
                onLighter={(on) => setLighterToday(today, on)}
                onWhy={onRecoveryWhy ? () => onRecoveryWhy(recovery) : undefined}
                onNotToday={() => dismissToday(today)}
              />
            ) : null}
            {walkLine}
          </View>
          {chevron}
        </Pressable>
        <GymPicker
          open={picker}
          onClose={() => setPicker(false)}
          gyms={gyms}
          selected={gym?.clientId ?? null}
          today={today}
          anchor={anchor}
          onPick={choose}
          onAdd={() => {
            setPicker(false);
            onAddGym?.();
          }}
        />
      </>
    );
  }

  let line: string;
  if (!readiness) line = copy['move.empty.noPlan.cta'];
  else if (!cleared) line = copy['move.empty.held'];
  else line = fmt('move.resume', { n: next });

  return (
    <Pressable
      testID="today-workout"
      accessibilityRole="button"
      accessibilityLabel={[line, cleared ? chipText : null, walk].filter(Boolean).join(', ')}
      onPress={cleared && resuming ? (onResume ?? onOpen) : onOpen}
      style={({ pressed }) => card(pressed)}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[body, { color: t.text, fontFamily: cleared ? fonts.body600 : fonts.body400 }]}>{line}</Text>
        {/* Resume: the open session's gym, read-only (the card opens the session). */}
        {cleared ? (
          <Text testID="today-gym-chip-text" style={[label, { color: t.muted }]}>
            {chipText}
          </Text>
        ) : null}
        {walkLine}
      </View>
      {chevron}
    </Pressable>
  );
}

/**
 * The gym button is a real 48 dp row (PM): its own height and padding, no vertical hitSlop, so its
 * touch area never reaches lines 1 or 3 (a tap on their edges opens the preview). 8 dp beside it.
 */
export const GYM_HIT_SLOP = { top: 0, bottom: 0, left: 8, right: 8 };
const GYM_ROW_PADDING = 8;
