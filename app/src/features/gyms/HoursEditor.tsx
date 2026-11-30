/**
 * A gym's hours editor (brief §1.6, §5). Seven day rows, from the locale's first day of
 * the week, each with Hours · Closed · Not sure:
 *  - Hours shows its intervals ("6:00 am – 10:00 pm"); tap one to edit it with two time
 *    steppers, "Open past midnight" (the day's last interval) and Remove;
 *  - + Add hours (hidden at 3) and Open 24 hours per day;
 *  - Copy to weekdays / Copy to every day under the first day with hours.
 * Problems show inline under their interval, in words in the text colour, and Save is
 * disabled while any shows. The edit is a draft until Save writes one update with the
 * whole hours object (row plus outbox op, never awaiting the network).
 *
 * Cover screen: a full-screen sheet (its own screen), one day per row, intervals
 * wrapping under the day name. 600 dp and up: a 7-row table across the whole width
 * (the list pane steps aside), intervals inline, the Copy buttons on the right.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { WeeklyHours } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { useIsWide } from '@/ui/layout';
import { gymsCopy } from './copy';
import { findGym, updateGym } from './data';
import { SaveFailed } from './editors/shared';
import {
  addInterval,
  copyTo,
  DAYS,
  dayState,
  formatTime,
  hoursForSave,
  isPastMidnight,
  mergePastMidnight,
  nextInterval,
  removeInterval,
  setIntervalClose,
  openPastMidnight,
  orderedDays,
  set24h,
  setDayState,
  validateDay,
  validateHours,
  type DayError,
  type DayKey,
  type DayState,
  summaryIntervals,
  type Interval,
} from './hours';
import { firstWeekday, uses24hClock } from './locale';
import { canonicalEqual } from './summary';
import { TimeStepper } from './TimeStepper';
import { GymFrame, SwitchRow } from './ui';

const GYMS_PATH = '/settings/gyms';

/** 2026-11-30 is a Monday: a reference week for the locale's day names. */
function dayName(d: DayKey, weekday: 'long' | 'short'): string {
  return new Date(2026, 10, 30 + DAYS.indexOf(d)).toLocaleDateString(undefined, { weekday });
}

/** "6:00 am – 10:00 pm", "6:00 pm – Midnight" for a 24:00 close, or "Open 24 hours" for 00:00–24:00. */
export function intervalText(iv: Interval, uses24h: boolean): string {
  if (iv.open === '00:00' && iv.close === '24:00') return gymsCopy['hours.24h'];
  const close = iv.close === '24:00' ? gymsCopy['hours.midnight.short'] : formatTime(iv.close, uses24h, true);
  return `${formatTime(iv.open, uses24h, true)} – ${close}`;
}

/**
 * The detail's week summary: runs of days with the same hours, from the locale's first
 * day ("Mon–Fri 6:00 am – 10:00 pm", "Sat Closed", "Sun 6:00 pm – 2:00 am" for hours past
 * midnight). Unknown days are left out.
 */
export function weekSummary(h: WeeklyHours | null, first: number, uses24h: boolean): string[] {
  if (!h) return [];
  const lines: string[] = [];
  const days = orderedDays(first);
  // Hours past midnight show joined on the opening day, never split across two (PM, QA).
  const shown = days.map((d) => summaryIntervals(h, d));
  let i = 0;
  while (i < days.length) {
    const day = shown[i];
    let j = i;
    while (j + 1 < days.length && day && canonicalEqual(shown[j + 1], day)) j += 1;
    if (day) {
      const range = j > i ? `${dayName(days[i], 'short')}–${dayName(days[j], 'short')}` : dayName(days[i], 'short');
      const text = day.length === 0 ? gymsCopy['hours.state.closed'] : day.map((iv) => intervalText(iv, uses24h)).join(', ');
      lines.push(`${range} ${text}`);
    }
    i = j + 1;
  }
  return lines;
}

const ERRORS: Record<DayError['error'], string> = {
  order: gymsCopy['hours.error.order'],
  overlap: gymsCopy['hours.error.overlap'],
  tooMany: gymsCopy['hours.error.tooMany'],
};

/** The route's screen: loads the gym, holds the draft, and saves. */
export function GymHoursScreen({ clientId, embedded }: { clientId: string | null; embedded: boolean }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const wide = useIsWide();
  const gym = useLive(() => findGym(db, clientId), [db, clientId], ['gyms']);
  // The draft is the stored hours until the first edit (a pull before then shows through);
  // it's the screen's state, so it survives unfolding.
  const [draft, setDraft] = useState<{ clientId: string; hours: WeeklyHours | null } | null>(null);
  const [failed, setFailed] = useState(false);

  const ready = gym !== null;
  const hours = gym ? (draft?.clientId === gym.clientId ? draft.hours : (gym.hours ?? null)) : null;
  const errors = validateHours(hours);
  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace(gym ? `${GYMS_PATH}/${gym.clientId}` : GYMS_PATH);
  };
  const save = () => {
    if (!gym || errors.length > 0) return;
    const next = hoursForSave(hours);
    if (!canonicalEqual(next, gym.hours ?? null)) {
      try {
        updateGym(db, gym.clientId, { hours: next });
      } catch {
        setFailed(true);
        return;
      }
    }
    close();
  };

  return (
    <GymFrame title={gymsCopy['hours.title']} embedded={embedded} back testID={gym ? `gym-hours-${gym.clientId}` : undefined} wide={wide}>
      {ready ? (
        <>
          {hours === null ? <Text style={[body, { color: t.text }]}>{gymsCopy['hours.empty']}</Text> : null}
          <HoursEditor
            value={hours}
            onChange={(h) => {
              setFailed(false);
              setDraft({ clientId: gym.clientId, hours: h });
            }}
            wide={wide}
            uses24h={uses24hClock()}
            first={firstWeekday()}
          />
          {failed ? <SaveFailed /> : null}
          <Button title={gymsCopy['gyms.save']} onPress={save} disabled={errors.length > 0} />
        </>
      ) : null}
    </GymFrame>
  );
}

type Open = { day: DayKey; index: number } | null;

export function HoursEditor({
  value,
  onChange,
  wide,
  uses24h,
  first,
}: {
  value: WeeklyHours | null;
  onChange: (h: WeeklyHours | null) => void;
  wide: boolean;
  uses24h: boolean;
  /** The locale's first weekday (ISO, 1 = Monday). */
  first: number;
}) {
  const { t } = useTheme();
  const [open, setOpen] = useState<Open>(null);
  // "Open past midnight" refused (tomorrow is full, or its hours start too early): shown
  // under that interval until the next edit.
  const [refused, setRefused] = useState<{ day: DayKey; index: number; error: 'overlap' | 'tooMany' } | null>(null);
  // A copy refused (it would overlap, or make 4 on a day): shown under the Copy buttons until the next edit.
  const [copyRefused, setCopyRefused] = useState<{ day: DayKey; error: 'overlap' | 'tooMany' } | null>(null);
  const days = orderedDays(first);
  const firstFilled = days.find((d) => dayState(value, d) === 'hours') ?? null;

  const edit = (h: WeeklyHours | null) => {
    setRefused(null);
    setCopyRefused(null);
    onChange(h);
  };
  const intervalsOf = (d: DayKey): Interval[] => value?.[d] ?? [];
  const setInterval = (d: DayKey, i: number, iv: Interval) =>
    edit({ ...(value ?? {}), [d]: intervalsOf(d).map((x, n) => (n === i ? iv : x)) });

  const actions: DayActions = {
    setState: (d, s) => {
      if (open?.day === d) setOpen(null);
      edit(setDayState(value, d, s));
    },
    add: (d) => {
      const list = intervalsOf(d);
      const next = nextInterval(list);
      if (!next) return;
      edit({ ...(value ?? {}), [d]: addInterval(list) });
      setOpen({ day: d, index: next.index });
    },
    all24: (d) => {
      setOpen(null);
      edit(set24h(value, d));
    },
    copy: (d, target) => {
      setOpen(null);
      if (!value) return;
      const r = copyTo(value, d, target);
      if (r.ok) edit(r.hours);
      else setCopyRefused({ day: d, error: r.error });
    },
    toggle: (d, i) => setOpen(open?.day === d && open.index === i ? null : { day: d, index: i }),
    setOpenTime: (d, i, v) => setInterval(d, i, { ...intervalsOf(d)[i], open: v }),
    // Moving a past-midnight close off 24:00 takes tomorrow's early part back first.
    setCloseTime: (d, i, v) => edit(setIntervalClose(value ?? {}, d, i, v)),
    pastMidnight: (d, i, on) => {
      if (!value) return;
      if (!on) return edit(mergePastMidnight(value, d));
      const r = openPastMidnight(value, d, i);
      if (r.ok) edit(r.hours);
      // Shown by the toggle that was pressed, not on tomorrow's row.
      else setRefused({ day: d, index: i, error: r.error });
    },
    remove: (d, i) => {
      setOpen(null);
      edit(removeInterval(value ?? {}, d, i));
    },
  };

  return (
    <View testID={wide ? 'hours-layout-table' : 'hours-layout-rows'} style={wide ? [styles.table, { backgroundColor: t.surface }] : styles.rows}>
      {days.map((d, n) => (
        <DayRow
          key={d}
          day={d}
          hours={value}
          wide={wide}
          last={n === days.length - 1}
          uses24h={uses24h}
          copyHere={firstFilled === d}
          open={open?.day === d ? open.index : null}
          refused={refused?.day === d ? refused : null}
          copyError={copyRefused?.day === d ? copyRefused.error : null}
          actions={actions}
        />
      ))}
    </View>
  );
}

interface DayActions {
  setState(d: DayKey, s: DayState): void;
  add(d: DayKey): void;
  all24(d: DayKey): void;
  copy(d: DayKey, target: 'weekdays' | 'all'): void;
  toggle(d: DayKey, i: number): void;
  setOpenTime(d: DayKey, i: number, v: string): void;
  setCloseTime(d: DayKey, i: number, v: string): void;
  pastMidnight(d: DayKey, i: number, on: boolean): void;
  remove(d: DayKey, i: number): void;
}

const STATES: { state: DayState; key: 'hours.state.hours' | 'hours.state.closed' | 'hours.state.unknown' }[] = [
  { state: 'hours', key: 'hours.state.hours' },
  { state: 'closed', key: 'hours.state.closed' },
  { state: 'unknown', key: 'hours.state.unknown' },
];

function DayRow({
  day,
  hours,
  wide,
  last,
  uses24h,
  copyHere,
  open,
  refused,
  copyError,
  actions,
}: {
  day: DayKey;
  hours: WeeklyHours | null;
  wide: boolean;
  last: boolean;
  uses24h: boolean;
  copyHere: boolean;
  open: number | null;
  refused: { index: number; error: 'overlap' | 'tooMany' } | null;
  copyError: 'overlap' | 'tooMany' | null;
  actions: DayActions;
}) {
  const { t } = useTheme();
  const state = dayState(hours, day);
  const list = hours?.[day] ?? [];
  const errors = validateDay(list);
  const name = dayName(day, 'long');
  const is24 = list.length === 1 && list[0].open === '00:00' && list[0].close === '24:00';

  const stateChips = (
    <View accessibilityRole="radiogroup" accessibilityLabel={name} style={styles.chips}>
      {STATES.map(({ state: s, key }) => (
        <StateChip key={s} text={gymsCopy[key]} on={state === s} onPress={() => actions.setState(day, s)} />
      ))}
    </View>
  );

  const intervals =
    state === 'hours' ? (
      <View style={styles.intervals}>
        {list.map((iv, i) => (
          <IntervalItem
            key={i}
            day={day}
            index={i}
            iv={iv}
            hours={hours}
            uses24h={uses24h}
            open={open === i}
            lastOfDay={i === list.length - 1}
            error={(refused?.index === i ? refused.error : null) ?? errors.find((e) => e.index === i)?.error ?? null}
            actions={actions}
          />
        ))}
        <View style={styles.chips}>
          {/* Hidden when the day has no room: 3 already, or no free time (never 23:45–24:00 after a day to midnight). */}
          {nextInterval(list) ? (
            <Button variant="plain" title={gymsCopy['hours.add']} accessibilityLabel={gymsCopy['hours.add.spoken']} onPress={() => actions.add(day)} />
          ) : null}
          {is24 ? null : <Button variant="plain" title={gymsCopy['hours.24h']} onPress={() => actions.all24(day)} />}
        </View>
      </View>
    ) : null;

  const copyButtons = copyHere ? (
    <>
      <CopyButton title={gymsCopy['hours.copy.weekdays']} onPress={() => actions.copy(day, 'weekdays')} />
      <CopyButton title={gymsCopy['hours.copy.all']} onPress={() => actions.copy(day, 'all')} />
      {copyError ? (
        <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
          {ERRORS[copyError]}
        </Text>
      ) : null}
    </>
  ) : null;

  const heading = (
    <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
      {name}
    </Text>
  );

  if (wide) {
    return (
      <View
        testID={`hours-day-${day}`}
        style={[styles.tableRow, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }]}
      >
        <View style={styles.tableDay}>{heading}</View>
        <View style={styles.tableMid}>
          {stateChips}
          {intervals}
        </View>
        <View testID={`hours-copy-${day}`} style={styles.tableCopy}>
          {copyButtons}
        </View>
      </View>
    );
  }
  return (
    <View testID={`hours-day-${day}`} style={[styles.card, { backgroundColor: t.surface }]}>
      {heading}
      {stateChips}
      {intervals}
      {copyButtons ? <View style={{ gap: 8 }}>{copyButtons}</View> : null}
    </View>
  );
}

function IntervalItem({
  day,
  index,
  iv,
  hours,
  uses24h,
  open,
  lastOfDay,
  error,
  actions,
}: {
  day: DayKey;
  index: number;
  iv: Interval;
  hours: WeeklyHours | null;
  uses24h: boolean;
  open: boolean;
  lastOfDay: boolean;
  error: DayError['error'] | null;
  actions: DayActions;
}) {
  const { t } = useTheme();
  const text = intervalText(iv, uses24h);
  const past = isPastMidnight(hours, day, index);
  return (
    <View style={[styles.interval, open && { backgroundColor: t.surface2, borderRadius: radii.md, padding: 10 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        accessibilityState={{ expanded: open }}
        onPress={() => actions.toggle(day, index)}
        style={({ pressed }) => [styles.intervalBtn, { backgroundColor: open ? t.surfaceHi : t.surface2, opacity: pressed ? 0.85 : 1 }]}
      >
        <Icon name="schedule" size={20} color={t.text} />
        <Text style={[label, { color: t.text, fontFamily: fonts.body600, flexShrink: 1 }]}>{text}</Text>
        <Icon name={open ? 'expand_less' : 'expand_more'} size={20} color={t.muted} />
      </Pressable>
      {open ? (
        <View style={{ gap: 12 }}>
          {/* One under the other in both layouts: side by side, "Midnight (end of day)" broke mid-word. */}
          <View style={styles.steppers}>
            <TimeStepper kind="open" value={iv.open} uses24h={uses24h} onChange={(v) => actions.setOpenTime(day, index, v)} testID="time-open" />
            <TimeStepper kind="close" value={iv.close} uses24h={uses24h} onChange={(v) => actions.setCloseTime(day, index, v)} testID="time-close" />
          </View>
          {lastOfDay ? (
            <SwitchRow title={gymsCopy['hours.pastMidnight']} on={past} onChange={(on) => actions.pastMidnight(day, index, on)} />
          ) : null}
          <Button variant="plain" icon="remove" title={gymsCopy['hours.remove']} onPress={() => actions.remove(day, index)} />
        </View>
      ) : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
          {ERRORS[error]}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A Copy button: tonal (the raised surface, a border and a copy glyph), so it reads as a
 * button on the day's card. No red; 48 dp or more.
 */
function CopyButton({ title, onPress }: { title: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [styles.copy, { backgroundColor: t.surfaceHi, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
    >
      <Icon name="content_copy" size={20} color={t.text} />
      <Text style={[label, { color: t.text, fontFamily: fonts.body600, flexShrink: 1 }]}>{title}</Text>
    </Pressable>
  );
}

/** A state choice: shown by a tick, a bold label and an outline, never by colour alone. */
function StateChip({ text, on, onPress }: { text: string; on: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={text}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: on ? t.surfaceHi : t.surface2, borderColor: on ? t.accent : 'transparent', opacity: pressed ? 0.85 : 1 },
      ]}
    >
      {on ? <Icon name="check" size={18} color={t.accent} /> : null}
      <Text style={[label, { color: t.text, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 12 },
  card: { borderRadius: radii.lg, padding: 16, gap: 12 },
  table: { borderRadius: radii.lg, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingHorizontal: 16, paddingVertical: 14 },
  tableDay: { width: 120, minHeight: 48, justifyContent: 'center' },
  tableMid: { flex: 1, minWidth: 0, gap: 10 },
  tableCopy: { width: 200, gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radii.full,
    borderWidth: 2,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  intervals: { gap: 10 },
  copy: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  interval: { gap: 8 },
  intervalBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 8 },
  steppers: { gap: 10 },
});
