/**
 * "Planned breaks" (pauses.md, #981): the breaks running now and coming up, each with End it today
 * or Remove, the earlier ones below, and "Plan a break". Big targets and no date picker (the cover
 * screen at 2.0): a start and an end, each a day earlier or later, and the lengths as chips.
 */
import { PAUSE_MAX_DAYS, pauseAddDays, pauseLengthDays } from '@nokaru/shared';
import { useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { longDay } from '@/features/history/logic';
import { useLocalDate } from '@/features/today/useTodayData';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { PAUSES_COPY as C, PROBLEM_COPY } from './copy';
import { addPause, changePauseEnd, livePauses, pauseProblem, pauseState, removePause } from './data';
import type { PauseRow } from './schema';

/** Earlier breaks listed (the rest stay in the history). */
const EARLIER_SHOWN = 5;

export function PausesScreen() {
  const { t } = useTheme();
  const db = useDb();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const today = useLocalDate(tz);
  const rows = useLive(() => livePauses(db), [db], ['pauses']);
  const [planning, setPlanning] = useState(false);
  const { toast, show, undo } = useUndoToast();
  const current = rows.filter((p) => pauseState(p, today) !== 'over');
  const earlier = rows.filter((p) => pauseState(p, today) === 'over').reverse().slice(0, EARLIER_SHOWN);

  const endToday = (p: PauseRow) => {
    changePauseEnd(db, p, today, today)
      .then(() => {
        show(C.ended, () => void changePauseEnd(db, { ...p, toDate: today }, p.toDate, today).catch(() => undefined));
      })
      .catch(() => AccessibilityInfo.announceForAccessibility(C.failed));
  };
  const remove = (p: PauseRow) => {
    removePause(db, p.clientId)
      .then(() => show(C.removed, () => void addPause(db, { fromDate: p.fromDate, toDate: p.toDate }, today).catch(() => undefined)))
      .catch(() => AccessibilityInfo.announceForAccessibility(C.failed));
  };

  return (
    <View testID="pauses" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={C.title} back />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[body, { color: t.muted }]}>{C.intro}</Text>
        <Button icon="add" title={C.plan} onPress={() => setPlanning(true)} />
        {current.length === 0 ? <Text style={[body, { color: t.muted }]}>{C.none}</Text> : null}
        {current.map((p) => (
          <View key={p.clientId} testID={`pause-${p.clientId}`} style={[styles.card, { backgroundColor: t.surface }]}>
            <Text style={[sectionLabel, { color: t.muted }]}>{pauseState(p, today) === 'now' ? C.now : C.ahead}</Text>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{C.range(longDay(p.fromDate), longDay(p.toDate))}</Text>
            <Text style={[caption, { color: t.muted }]}>{C.length(pauseLengthDays(p.fromDate, p.toDate))}</Text>
            <View style={styles.actions}>
              {pauseState(p, today) === 'now' && p.toDate > today ? <Button variant="secondary" title={C.endToday} onPress={() => endToday(p)} /> : null}
              <Button variant="secondary" title={C.remove} onPress={() => remove(p)} />
            </View>
          </View>
        ))}
        {earlier.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
              {C.over}
            </Text>
            {earlier.map((p) => (
              <Text key={p.clientId} style={[body, { color: t.text }]}>
                {`${C.range(longDay(p.fromDate), longDay(p.toDate))} · ${C.length(pauseLengthDays(p.fromDate, p.toDate))}`}
              </Text>
            ))}
          </View>
        ) : null}
      </ScrollView>
      <PlanBreakSheet
        open={planning}
        today={today}
        rows={rows}
        onClose={() => setPlanning(false)}
        onSave={(p) =>
          addPause(db, p, today).then((id) => {
            setPlanning(false);
            show(C.planned, () => void removePause(db, id).catch(() => undefined));
          })
        }
      />
      <UndoToast toast={toast} onUndo={undo} />
    </View>
  );
}

/** "Plan a break": starts today, a week long, each end a day earlier or later, or a length chip. */
export function PlanBreakSheet({
  open,
  today,
  rows,
  onClose,
  onSave,
}: {
  open: boolean;
  today: string;
  rows: readonly PauseRow[];
  onClose(): void;
  onSave(p: { fromDate: string; toDate: string }): Promise<unknown>;
}) {
  return (
    <AdaptiveSheet open={open} onClose={onClose} cover="full" inner="side" title={C.plan} testID="plan-break-sheet">
      {open ? <PlanForm key={today} today={today} rows={rows} onClose={onClose} onSave={onSave} /> : null}
    </AdaptiveSheet>
  );
}

function PlanForm({ today, rows, onClose, onSave }: { today: string; rows: readonly PauseRow[]; onClose(): void; onSave(p: { fromDate: string; toDate: string }): Promise<unknown> }) {
  const { t } = useTheme();
  const [fromDate, setFrom] = useState(today);
  const [toDate, setTo] = useState(pauseAddDays(today, 6));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const problem = pauseProblem({ fromDate, toDate }, rows, today);
  const days = pauseLengthDays(fromDate, toDate);
  const moveStart = (by: number) => {
    const next = pauseAddDays(fromDate, by);
    setFrom(next);
    // The length stays: the end moves with the start
    setTo(pauseAddDays(toDate, by));
  };
  return (
    <>
      <DayRow title={C.starts} date={fromDate} testID="pause-from" onStep={moveStart} />
      <DayRow title={C.ends} date={toDate} testID="pause-to" onStep={(by) => setTo(pauseAddDays(toDate, by))} />
      <View accessibilityRole="radiogroup" accessibilityLabel={C.ends} style={styles.chips}>
        {C.lengths
          .filter((l) => l.days <= PAUSE_MAX_DAYS)
          .map((l) => {
            const on = days === l.days;
            return (
              <Pressable
                key={l.days}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={l.label}
                onPress={() => setTo(pauseAddDays(fromDate, l.days - 1))}
                style={[styles.chip, { backgroundColor: on ? t.accent : t.surface2 }]}
              >
                <Text style={[label, { color: on ? t.onAccent : t.text, fontFamily: fonts.body600 }]}>{l.label}</Text>
              </Pressable>
            );
          })}
      </View>
      <Text testID="pause-summary" accessibilityLiveRegion="polite" style={[body, { color: problem ? t.text : t.muted }]}>
        {problem ? PROBLEM_COPY[problem] : `${C.range(longDay(fromDate), longDay(toDate))} · ${C.length(days)}`}
      </Text>
      {failed ? <Text style={[caption, { color: t.text }]}>{C.failed}</Text> : null}
      <Button
        title={C.save}
        busy={busy}
        disabled={problem !== null || busy}
        onPress={() => {
          setBusy(true);
          setFailed(false);
          onSave({ fromDate, toDate })
            .catch(() => setFailed(true))
            .finally(() => setBusy(false));
        }}
      />
      <Button variant="plain" title={C.cancel} disabled={busy} onPress={onClose} />
    </>
  );
}

function DayRow({ title, date, testID, onStep }: { title: string; date: string; testID: string; onStep(by: number): void }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
        {title}
      </Text>
      <Text testID={testID} accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
        {longDay(date)}
      </Text>
      <View style={styles.chips}>
        <Button variant="secondary" icon="chevron_left" title={C.dayEarlier} accessibilityLabel={`${title}: ${C.dayEarlier}`} onPress={() => onStep(-1)} />
        <Button variant="secondary" icon="chevron_right" title={C.dayLater} accessibilityLabel={`${title}: ${C.dayLater}`} onPress={() => onStep(1)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  card: { borderRadius: radii.lg, padding: 16, gap: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, paddingHorizontal: 16, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
});
