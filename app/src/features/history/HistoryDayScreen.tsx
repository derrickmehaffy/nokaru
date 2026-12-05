import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { formatWeight, type Slot } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import type { Db } from '@/data/db';
import { now } from '@/data/clock';
import { useLive } from '@/data/live';
import { mealsForDay } from '@/data/queries';
import { markDayOff, unmarkDayOff } from '@/features/dayoff/data';
import { dayOffCopy } from '@/features/dayoff/copy';
import { DayMenu } from '@/features/dayoff/DayMenu';
import { DayOffLine } from '@/features/dayoff/DayOffLine';
import { ActivityRows } from '@/features/activity/ActivityRows';
import { SessionRows } from '@/features/gym/SessionRows';
import { useIsDayOff } from '@/features/dayoff/useDayOff';
import { logWeight, parseWeight, unitWord, weightInput } from '@/features/progress/logic';
import { dailyTargets, deleteMeal, groupThousands, heroState, logTextMeal, nextSlot, SLOT_LABEL, totals } from '@/features/today/logic';
import { MealList } from '@/features/today/MealList';
import { usePendingDelete } from '@/features/today/pendingDelete';
import { ProteinBar } from '@/features/today/ProteinBar';
import { SegmentBar } from '@/features/today/SegmentBar';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { useLocalDate } from '@/features/today/useTodayData';
import { CopyDaySheet } from '@/features/meal/CopyDaySheet';
import { copyToToday, undoCopies, type Copyable } from '@/features/meal/copyToToday';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { deviceTimeZone } from '@/setup/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, display, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { useIsWide } from '@/ui/layout';
import { totalMl, waterOn } from '@/features/water/data';
import { formatAmount, unitFor } from '@/features/water/units';
import { WaterDayList } from '@/features/water/WaterDayList';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { backfillMealAt, backfillWeighInAt } from './backfill';
import { hfmt, historyCopy } from './copy';
import { canBackfill, longDay, weekdayName } from './logic';
import { useLocalDate } from '@/features/today/useTodayData';
import { stepsBetween, weighInOn } from './queries';

/**
 * A past day (HistoryDay mockups): what was eaten against that day's target, protein, steps and
 * the weigh-in, a box to add a forgotten meal (stamped at the slot's time on that day, in the
 * profile's zone), the meals, and the day menu (day off, a weigh-in for that day).
 */
export function HistoryDayScreen({
  db,
  date,
  embedded = false,
}: {
  db: Db;
  date: string;
  /** Shown beside the list on the inner screen: no Back button, the list is right there. */
  embedded?: boolean;
}) {
  const { t } = useTheme();
  const router = useRouter();
  const wide = useIsWide();
  const profile = useProfile((s) => s.profile);
  const tz = profile?.timezone ?? deviceTimeZone();
  const units = profile?.units ?? 'imperial';
  const offline = useNetwork((s) => s.online === false);
  const day = weekdayName(date);
  // Within a year: adding to the day works (the server's date bound, #245); older days are view-only
  const editable = canBackfill(date, useLocalDate(tz));

  const allMeals = useLive(() => mealsForDay(db, date), [db, date], ['meal_entries']);
  const isDayOff = useIsDayOff(db, date);
  const steps = useLive(() => stepsBetween(db, date, date).get(date) ?? null, [db, date], ['daily_steps']);
  const weighIn = useLive(() => weighInOn(db, date), [db, date], ['weight_entries']);
  const waterMl = useLive(() => totalMl(waterOn(db, date)), [db, date], ['water_entries']);
  const waterUnit = unitFor(units);
  const [drinks, setDrinks] = useState(false);

  const { toast, show: showToast, undo } = useUndoToast();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const meals = useMemo(() => allMeals.filter((m) => !hidden.has(m.clientId)), [allMeals, hidden]);

  const targets = profile ? dailyTargets(profile, date) : null;
  const sum = totals(meals);
  const eaten = Math.round(sum.calories);
  const segments = meals.map((m) => m.calories ?? 0).filter((n) => n > 0);

  // --- writes -----------------------------------------------------------------------
  const setDayOff = (off: boolean, withToast = true) => {
    (off ? markDayOff(db, date) : unmarkDayOff(db, date))
      .then(() => {
        if (withToast) showToast(dayOffCopy[off ? 'toast.marked' : 'toast.unmarked'], () => setDayOff(!off, false));
      })
      .catch((e: unknown) => console.warn('history: could not change the day off', e));
  };

  const remove = (clientId: string) => {
    setHidden((h) => new Set(h).add(clientId));
    const unhide = () =>
      setHidden((h) => {
        const next = new Set(h);
        next.delete(clientId);
        return next;
      });
    showToast(historyCopy['meal.deleted'], unhide, () => {
      deleteMeal(db, clientId)
        .catch((e: unknown) => {
          console.warn('history: could not delete the meal', e);
          unhide();
        });
    });
  };

  // A Delete from this day's meal detail: this screen runs it, with Undo (pendingDelete.ts)
  const removeRef = useRef(remove);
  useEffect(() => {
    removeRef.current = remove;
  });
  useEffect(() => usePendingDelete.getState().claim(date), [date]);
  const pending = usePendingDelete((s) => s.clientId);
  useEffect(() => {
    if (!pending) return;
    const id = usePendingDelete.getState().take(date);
    if (id) removeRef.current(id);
  }, [pending, date]);

  const send = (text: string, slot: Slot) =>
    logTextMeal(db, { text, slot, tz, at: backfillMealAt(date, slot, tz) })
      .then((clientId) =>
        showToast(hfmt('meal.added', { day }), () => {
          deleteMeal(db, clientId).catch((e: unknown) => console.warn('history: undo failed', e));
        }),
      )
      .catch((e: unknown) => console.warn('history: could not log the meal', e));

  const [weighing, setWeighing] = useState(false);

  // "Copy this day to today" (#384 P2, Build: App 3's features/meal): a past day's meals, picked
  const today = useLocalDate(tz);
  const [copying, setCopying] = useState(false);
  const copyDay = (picked: Copyable[]) => {
    setCopying(false);
    copyToToday(db, picked, { tz, at: now() })
      .then((ids) =>
        showToast(ids.length === 1 ? 'Copied 1 meal to today' : `Copied ${ids.length} meals to today`, () => {
          undoCopies(db, ids).catch((e: unknown) => console.warn('history: undo of the copy failed', e instanceof Error ? e.message : e));
        }),
      )
      .catch((e: unknown) => console.warn('history: could not copy the day', e instanceof Error ? e.message : e));
  };

  // --- view -------------------------------------------------------------------------
  const menu = !editable ? undefined : (
    <DayMenu
      isDayOff={isDayOff}
      onToggleDayOff={() => setDayOff(!isDayOff)}
      extra={[
        { key: 'weigh', icon: 'scale', title: hfmt('menu.weighIn', { day }), onPress: () => setWeighing(true) },
        ...(date < today && meals.length > 0 ? [{ key: 'copy', icon: 'content_copy', title: 'Copy this day to today', onPress: () => setCopying(true) }] : []),
      ]}
    />
  );

  return (
    <View testID="history-day" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={longDay(date)} eyebrow={historyCopy['day.eyebrow']} back={!embedded} right={menu} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {isDayOff ? <DayOffLine onUndo={() => setDayOff(false)} /> : null}

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <DayHero eaten={eaten} target={targets?.calories ?? null} known={meals.every((m) => m.calories != null)} />
          <SegmentBar segments={segments} target={targets?.calories ?? null} />
          <View style={styles.between}>
            <Text style={[caption, { color: t.muted }]}>
              <Text style={{ color: t.text, fontFamily: fonts.numeral600 }}>{groupThousands(eaten)}</Text> eaten
            </Text>
            {targets ? (
              <Text style={[caption, { color: t.muted }]}>
                target <Text style={{ color: t.text, fontFamily: fonts.numeral600 }}>{groupThousands(targets.calories)}</Text>
              </Text>
            ) : null}
          </View>
          <ProteinBar proteinG={sum.proteinG} target={targets?.proteinG ?? null} />
          <View style={styles.chips}>
            <Chip icon="footprint" tint={t.steps} name={historyCopy['day.steps']} value={steps != null ? groupThousands(steps) : '—'} />
            <Chip
              icon="monitor_weight"
              tint={t.accent}
              name={historyCopy['day.weighIn']}
              value={weighIn != null ? formatWeight(weighIn, units).replace(/ (lb|kg)$/, '') : editable ? historyCopy['day.weighIn.add'] : '—'}
              onPress={weighIn == null && editable ? () => setWeighing(true) : undefined}
            />
            {/* The day's water: a tap lists its drinks (owner request) */}
            <Chip
              testID="history-day-water"
              icon="water_drop"
              tint={t.steps}
              name={historyCopy['day.water']}
              value={waterMl > 0 ? formatAmount(waterMl, waterUnit) : '—'}
              onPress={() => setDrinks(true)}
            />
          </View>
        </View>

        <SessionRows db={db} date={date} />
        <ActivityRows db={db} date={date} tz={tz} />

        {editable ? (
          <PastLogBox day={day} onSend={send} />
        ) : (
          <Text testID="history-too-old" style={[body, { color: t.muted, paddingHorizontal: 4 }]}>
            {historyCopy['day.tooOld']}
          </Text>
        )}

        {meals.length > 0 ? (
          <MealList
            meals={meals}
            tz={tz}
            offline={offline}
            title={historyCopy['day.meals']}
            onOpen={(clientId) => router.push(`/meal/${clientId}` as Href)}
            onDelete={remove}
          />
        ) : (
          <Text style={[body, { color: t.muted, paddingHorizontal: 4 }]}>{hfmt('day.noMeals', { day })}</Text>
        )}

        {wide && !isDayOff && editable ? (
          <Button variant="secondary" title={hfmt('day.markOff', { day })} onPress={() => setDayOff(true)} />
        ) : null}
      </ScrollView>
      <CopyDaySheet open={copying} day={day} meals={meals} onClose={() => setCopying(false)} onCopy={copyDay} />
      <UndoToast toast={toast} onUndo={undo} />
      <WaterDayList
        db={db}
        date={date}
        // "Sun, Nov 29", not just "Sun" (QA 2 on #280)
        day={longDay(date)}
        tz={tz}
        unit={waterUnit}
        visible={drinks}
        onClose={() => setDrinks(false)}
        onToast={(m, u) => showToast(m, u)}
      />
      <WeighInSheet
        // A fresh sheet (empty field, no error) each time it opens
        key={weighing ? 'open' : 'closed'}
        visible={weighing}
        day={day}
        units={units}
        onClose={() => setWeighing(false)}
        onSave={(kg) =>
          logWeight(db, { weightKg: kg, tz, at: backfillWeighInAt(date, tz) })
            .then(() => {
              setWeighing(false);
              showToast(hfmt('weighIn.saved', { day }), () => undefined);
            })
            .catch((e: unknown) => console.warn('history: could not log the weigh-in', e))
        }
      />
    </View>
  );
}

/** The day's big number: "~210 over", "140 under", "On target", or what was eaten with no target. */
function DayHero({ eaten, target, known }: { eaten: number; target: number | null; known: boolean }) {
  const { t } = useTheme();
  let big = groupThousands(eaten);
  let unit = 'kcal eaten';
  if (target != null && eaten > 0 && known) {
    const s = heroState(eaten, target);
    if (s.kind === 'at') {
      big = groupThousands(eaten);
      unit = 'on target';
    } else if (s.kind === 'over') {
      big = `~${groupThousands(s.n)}`;
      unit = 'over';
    } else {
      big = groupThousands(s.n);
      unit = 'under';
    }
  }
  return (
    <View accessible accessibilityLabel={`${big.replace('~', 'about ')} ${unit}`} style={styles.hero}>
      <Text style={[display, { color: t.text, fontFamily: fonts.numeral700 }]} maxFontSizeMultiplier={1.4}>
        {big}
      </Text>
      <Text style={[body, { color: t.muted, fontFamily: fonts.body500 }]} maxFontSizeMultiplier={1.6}>
        {unit}
      </Text>
    </View>
  );
}

function Chip({
  testID,
  icon,
  tint,
  name,
  value,
  onPress,
}: {
  testID?: string;
  icon: string;
  tint: string;
  name: string;
  value: string;
  onPress?: () => void;
}) {
  const { t } = useTheme();
  const inner = (
    <>
      <Icon name={icon} size={18} color={tint} />
      <Text style={[caption, { color: t.muted }]}>{name}</Text>
      <Text style={[caption, { color: t.text, fontFamily: fonts.numeral600 }]}>{value}</Text>
    </>
  );
  return onPress ? (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${name}: ${value}`}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: t.surface2 }]}
    >
      {inner}
    </Pressable>
  ) : (
    <View testID={testID} accessible accessibilityLabel={`${name}: ${value}`} style={[styles.chip, { backgroundColor: t.surface2 }]}>
      {inner}
    </View>
  );
}

/** "Forgot something on Wed?": text and a slot chip; the meal is estimated like Today's. */
function PastLogBox({ day, onSend }: { day: string; onSend: (text: string, slot: Slot) => void }) {
  const { t } = useTheme();
  const [text, setText] = useState('');
  const [slot, setSlot] = useState<Slot>('dinner');
  const canSend = text.trim().length > 0;
  const submit = () => {
    if (!canSend) return;
    onSend(text.trim(), slot);
    setText('');
  };
  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]} maxFontSizeMultiplier={1.6}>
        {hfmt('day.forgot', { day })}
      </Text>
      <View style={styles.inputRow}>
        <TextInput
          accessibilityLabel={hfmt('day.forgot', { day })}
          placeholder={historyCopy['day.forgot.placeholder']}
          placeholderTextColor={t.muted}
          value={text}
          onChangeText={setText}
          onSubmitEditing={submit}
          multiline
          style={[body, styles.input, { color: t.text, backgroundColor: t.surface2, borderColor: t.inputBorder }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Log meal"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={submit}
          style={[styles.send, { backgroundColor: canSend ? t.accent : t.surface2 }]}
        >
          <Icon name="arrow_upward" color={canSend ? t.onAccent : t.muted} />
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${SLOT_LABEL[slot]} · tap to change`}
        onPress={() => setSlot(nextSlot(slot))}
        style={[styles.slot, { borderColor: t.accent }]}
      >
        <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{SLOT_LABEL[slot]}</Text>
        <Icon name="expand_more" size={20} color={t.accent} />
      </Pressable>
    </View>
  );
}

/** A small sheet to type a weigh-in for the day (stamped 07:00 that day). */
function WeighInSheet({
  visible,
  day,
  units,
  onClose,
  onSave,
}: {
  visible: boolean;
  day: string;
  units: 'imperial' | 'metric';
  onClose: () => void;
  onSave: (kg: number) => void;
}) {
  const { t } = useTheme();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const kg = parseWeight(text, units);
    if (kg == null) {
      setError(hfmt('weighIn.invalid', { example: units === 'imperial' ? '214.6' : '97.3' }));
      return;
    }
    onSave(kg);
  };
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]}
        onPress={onClose}
      />
      <View testID="weigh-in-sheet" style={[styles.sheet, { backgroundColor: t.surfaceHi }]}>
        <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {hfmt('weighIn.title', { day })}
        </Text>
        <View style={styles.inputRow}>
          <TextInput
            accessibilityLabel={`Weight in ${units === 'imperial' ? 'pounds' : 'kilograms'}`}
            value={text}
            onChangeText={(v) => {
              setError(null);
              setText(weightInput(v));
            }}
            onSubmitEditing={save}
            keyboardType="decimal-pad"
            autoFocus
            style={[body, styles.input, { color: t.text, backgroundColor: t.surface2, borderColor: t.inputBorder }]}
          />
          <Text style={[body, { color: t.muted }]}>{unitWord(units)}</Text>
        </View>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
            {error}
          </Text>
        ) : null}
        <Button title={historyCopy['weighIn.save']} onPress={save} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 96, gap: 12 },
  card: { borderRadius: radii.lg, padding: 18, gap: 14 },
  // Wraps at large text, so "1,850" and "kcal eaten" never run past the card
  hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 },
  between: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 12, borderRadius: radii.full },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // A visible edge (3:1): the fill alone barely differs from the card
  input: { flex: 1, minHeight: 48, borderRadius: radii.md, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
  send: { width: 48, height: 48, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  slot: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radii.full,
    borderWidth: 1.5,
  },
  sheet: { position: 'absolute', left: 16, right: 16, top: '30%', borderRadius: radii.lg, padding: 20, gap: 14 },
});
