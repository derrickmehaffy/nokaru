/**
 * (4a) The plan preview (`/gym/plan`): the next session as Start will open it, read only. It is
 * previewPlan: the same draft builder and inputs as initDraft, in memory, never saved (no draft,
 * no outbox, no server field; fully offline). So it shows this gym's swaps and the weights Start
 * pre-fills, with the gym card's own why line.
 *
 * Cover (one column, the owner's screen at the gym), in the gym day's hierarchy (#253): a slim
 * one-line top bar (Back and "Session 4 · Week 2"), then in the list the estimate line, the gym
 * chip (it opens the picker, and the preview re-runs for the gym picked), the warm-up, one compact
 * row per lift (its title up to two lines), the finisher, and Start session pinned at the bottom
 * above the navigation bar's inset. At 200% text the rows grow and the why lines wrap.
 *
 * Inner (600 dp and up): two panes like the gym day. The list on the left (a tap selects a lift),
 * the selected lift's detail on the right (its prescription, the starting weight and why, last
 * time's sets, and how to set up), with Start session pinned under it.
 *
 * Not offered while a session is open (the gym day is the plan) or before the readiness check
 * is cleared: reached anyway (a stale link), it hands over at once (`onUnavailable`).
 */
import { useEffect, useMemo, useState } from 'react';
import { setsFor, weekOf } from '@nokaru/shared';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { cardioFor, cardioRow, warmupSetsLine } from './cardio';
import { copy, fmt, liftWord, plural } from './copy';
import { liveAdded, PLANNED_MINUTES, possibleSlots } from './draft';
import { GymChip, type Anchor } from './GymChip';
import { GymPicker } from './GymPicker';
import { pickForNextSession, type GymPick } from './gymToday';
import { CARD_TITLE, otherGymWords } from './GymDayScreen';
import { exerciseInfo, rirFor } from './library';
import { useNextSessionGym } from './MoveSummary';
import { sessionTitle } from './sessionTitle';
import { useProfileToday } from './profileDate';
import { draftOpen, estimateMinutes, previewPlan, previewRows, type PreviewRow } from './preview';
import { lastLine } from './progress';
import { isCleared, useReadiness } from './readiness';
import { GYM_TARGET, GymButton, Muted } from './ui';
import { spokenText } from '@/units/display';

/** The list pane at 600 dp and up (the gym day's LIST_PANE_DP). */
const LIST_PANE = 300;
const WIDE = 600;

export interface PlanPreviewProps {
  db: Db;
  /** Start session: open the gym day (it creates the session, as Move's Start does). */
  onStart: () => void;
  onBack: () => void;
  /** No preview to show (a session is open, or the readiness check isn't cleared). */
  onUnavailable: () => void;
  /** "+ Add a gym" in the picker. */
  onAddGym?: () => void;
}

export function PlanPreview({ db, onStart, onBack, onUnavailable, onAddGym }: PlanPreviewProps) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const readiness = useReadiness();
  const today = useProfileToday();
  const { gyms, gym, chipText, version, bumpGym, resuming } = useNextSessionGym(db, today);
  const available = !resuming && readiness !== null && isCleared(readiness);

  // Re-run for the gym picked, a pull, or a new day. Explicit deps: the reads are outside React.
  const preview = useMemo(
    () => (available && !draftOpen(db) ? previewPlan(db) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/gym/today are refresh keys
    [db, available, version, gym?.clientId, today],
  );
  useEffect(() => {
    if (!preview) onUnavailable();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when there is nothing to preview
  }, [preview === null]);

  const rows = useMemo(() => (preview ? previewRows(preview) : []), [preview]);
  const lifts = rows.filter((r): r is Extract<PreviewRow, { kind: 'lift' }> => r.kind === 'lift');
  const [pick, setPick] = useState<string | null>(null);
  const selected = lifts.find((r) => r.slot === pick) ?? lifts[0] ?? null;

  const [picker, setPicker] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  const choose = (p: GymPick) => {
    pickForNextSession(p, today);
    setPicker(false);
    bumpGym();
  };

  if (!preview) return <View testID="plan-unavailable" style={{ flex: 1, backgroundColor: t.gymBg }} />;
  const { draft } = preview;

  const { planWeek } = weekOf(draft.sequenceNo);
  const headerText =
    planWeek === 1 && !draft.plan
      ? copy['gym.header.week1']
      : sessionTitle(draft);
  const n = possibleSlots(draft).length + liveAdded(draft).length;
  const sub = fmt('gym.header.sub', { min: estimateMinutes(draft), n, liftWord: liftWord(n) });

  // The gym day's slim top bar (#253): one line, so it never grows at large text.
  const header = (
    <View testID="plan-topbar" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 16, minHeight: GYM_TARGET }}>
      <Pressable
        testID="plan-back"
        accessibilityRole="button"
        accessibilityLabel={copy['ready.back']}
        onPress={onBack}
        style={{ width: GYM_TARGET, height: GYM_TARGET, alignItems: 'center', justifyContent: 'center', borderRadius: radii.full }}
      >
        <Icon name="arrow_back" color={t.text} />
      </Pressable>
      <Text
        testID="plan-header"
        accessibilityRole="header"
        numberOfLines={1}
        maxFontSizeMultiplier={1.6}
        style={[title, { color: t.text, flex: 1 }]}
      >
        {headerText}
      </Text>
    </View>
  );

  const cardio = cardioFor(draft);
  const warmupSets = warmupSetsLine(draft);
  const list = (
    <>
      <Muted testID="plan-header-sub" accessibilityLabel={spokenText(sub)}>
        {sub}
      </Muted>
      <GymChip testID="plan-gym-chip" text={chipText} onPress={() => setPicker(true)} onAnchor={setAnchor} />
      <PlainRow
        testID="plan-warmup"
        title={cardioRow('warmup', cardio.warmup, PLANNED_MINUTES.warmup, null)}
        lines={warmupSets && !wide ? [warmupSets] : []}
      />
      {rows.map((r) =>
        r.kind === 'skip' ? (
          <PlainRow key={r.slot} testID={`plan-skip-${r.slot}`} title={r.text} muted />
        ) : wide ? (
          <LiftRowCompact key={r.slot} row={r} selected={r.slot === selected?.slot} onPress={() => setPick(r.slot)} />
        ) : (
          <LiftRow key={r.slot} row={r} />
        ),
      )}
      <PlainRow testID="plan-finisher" title={cardioRow('finisher', cardio.finisher, PLANNED_MINUTES.finisher, null)} />
    </>
  );

  const footer = (
    <View testID="plan-footer" style={{ paddingTop: 8, paddingBottom: 8 + insets.bottom, paddingHorizontal: wide ? 0 : 16 }}>
      <GymButton testID="plan-start" primary label={copy['plan.start']} onPress={onStart} />
    </View>
  );

  return (
    <View testID="plan-preview" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top }}>
      <View style={{ paddingHorizontal: 4 }}>{header}</View>
      {wide ? (
        <View testID="plan-panes" style={{ flex: 1, flexDirection: 'row', gap: 16, paddingHorizontal: 16 }}>
          <ScrollView
            testID="plan-list"
            style={{ width: LIST_PANE, flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={{ paddingTop: 4, gap: 8, paddingBottom: 24 + insets.bottom }}
          >
            {list}
          </ScrollView>
          <View testID="plan-pane" style={{ flex: 1 }}>
            <ScrollView key={selected?.slot ?? 'none'} contentContainerStyle={{ paddingTop: 4, gap: 12, paddingBottom: 24 }}>
              {selected ? (
                <LiftDetail row={selected} week={planWeek} lighter={preview.draft.lighter === true} atGym={otherGymWords(db, preview.inputs.lastAt[selected.variantId])} />
              ) : null}
              {warmupSets ? <Muted testID="plan-warmup-sets">{warmupSets}</Muted> : null}
            </ScrollView>
            {footer}
          </View>
        </View>
      ) : (
        <>
          <ScrollView testID="plan-list" style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 8 }}>
            {list}
          </ScrollView>
          {footer}
        </>
      )}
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
    </View>
  );
}

/** A warm-up, finisher or skip row: a title and optional lines, one accessible group. */
function PlainRow({ testID, title, lines = [], muted = false }: { testID: string; title: string; lines?: string[]; muted?: boolean }) {
  const { t } = useTheme();
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={[title, ...lines].join('. ')}
      style={{ backgroundColor: t.surface, borderRadius: radii.md, paddingHorizontal: 16, paddingVertical: 12, gap: 2, minHeight: GYM_TARGET, justifyContent: 'center' }}
    >
      <Text style={[body, { color: muted ? t.muted : t.text, fontFamily: muted ? fonts.body400 : fonts.body600 }]}>{title}</Text>
      {lines.map((l) => (
        <Muted key={l}>{l}</Muted>
      ))}
    </View>
  );
}

type LiftPreviewRow = Extract<PreviewRow, { kind: 'lift' }>;

/** Cover: a lift's row. "Leg press · 2 × 10–12", then the weight and why, the swap and the warm-up set. */
function LiftRow({ row }: { row: LiftPreviewRow }) {
  const { t } = useTheme();
  return (
    <View
      testID={`plan-row-${row.slot}`}
      accessible
      accessibilityLabel={row.label}
      style={{ backgroundColor: t.surface, borderRadius: radii.md, paddingHorizontal: 16, paddingVertical: 12, gap: 2 }}
    >
      {/* No line limit: a long name at large text wraps, and its reps are never cut off (QA 1 on #797) */}
      <Text testID={`plan-title-${row.slot}`} style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
        {row.title}
      </Text>
      {row.badge ? <Muted testID={`plan-badge-${row.slot}`}>{row.badge}</Muted> : null}
      <Text testID={`plan-why-${row.slot}`} style={[label, { color: t.text }]}>
        {row.weight && !row.whyNamesWeight ? `${row.weight} · ${row.why}` : row.why}
      </Text>
      {row.swap ? <Muted testID={`plan-swap-${row.slot}`}>{row.swap}</Muted> : null}
      {row.warmup ? <Muted testID={`plan-warmup-${row.slot}`}>{row.warmup}</Muted> : null}
    </View>
  );
}

/** Inner: a lift's row in the list pane. A tap selects it (an outline and an arrow, not colour alone). */
function LiftRowCompact({ row, selected, onPress }: { row: LiftPreviewRow; selected: boolean; onPress: () => void }) {
  const { t } = useTheme();
  const line = row.weight ? `${row.sets} · ${row.weight}` : row.sets;
  return (
    <Pressable
      testID={`plan-row-${row.slot}`}
      accessibilityRole="button"
      accessibilityLabel={row.label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        backgroundColor: t.surface,
        borderRadius: radii.md,
        padding: 14,
        borderWidth: 2,
        borderColor: selected ? t.accent : 'transparent',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {row.name}
        </Text>
        {row.badge ? <Muted testID={`plan-badge-${row.slot}`}>{row.badge}</Muted> : null}
        <Muted>{line}</Muted>
      </View>
      {selected ? <Icon name="chevron_right" size={22} color={t.accent} /> : null}
    </Pressable>
  );
}

/** Inner: the selected lift. Its prescription, where it starts and why, last time, and how to set up. */
function LiftDetail({ row, week, lighter, atGym }: { row: LiftPreviewRow; week: number; lighter: boolean; atGym: string | null }) {
  const { t } = useTheme();
  const info = exerciseInfo(row.variantId);
  // The gym card's target line.
  const n = setsFor({ planWeek: week, exercise: row.variantId, lighterWeek: lighter }).requiredSets;
  const target =
    week === 1 ? copy['lift.target.week1'] : fmt('lift.target', { sets: n, rir: rirFor(week), setsWord: plural(n, 'set', 'sets') });
  // Set-up tips open for a first time, as on the gym card.
  const [setupPick, setSetupPick] = useState<{ variant: string; open: boolean } | null>(null);
  const setupOpen = setupPick?.variant === row.variantId ? setupPick.open : !row.last;
  return (
    <View
      testID={`plan-detail-${row.slot}`}
      style={{ backgroundColor: t.surfaceHi, borderRadius: radii.lg, padding: 16, gap: 10, borderWidth: 1, borderColor: t.accentSoft }}
    >
      {/* The gym card's title: 22 sp, up to two lines (#253). */}
      <Text accessibilityRole="header" numberOfLines={2} maxFontSizeMultiplier={1.6} style={[CARD_TITLE, { color: t.text }]}>
        {row.name}
      </Text>
      <Muted>{target}</Muted>
      {row.weight ? (
        <Text
          testID="plan-detail-start"
          accessibilityLabel={fmt('plan.detail.start', { weight: row.weightSaid ?? row.weight })}
          style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {fmt('plan.detail.start', { weight: row.weight })}
        </Text>
      ) : null}
      <Text testID="plan-detail-why" accessibilityLabel={row.whySaid} style={[label, { color: t.text }]}>
        {row.why}
      </Text>
      {row.last ? (
        <Muted testID="plan-detail-last" accessibilityLabel={lastLine(row.last, row.variantId, atGym, true)}>
          {lastLine(row.last, row.variantId, atGym)}
        </Muted>
      ) : null}
      {row.swap ? <Muted>{row.swap}</Muted> : null}
      {row.warmup ? <Muted>{row.warmup}</Muted> : null}
      {info ? (
        <>
          <Pressable
            testID="plan-howto"
            accessibilityRole="button"
            accessibilityState={{ expanded: setupOpen }}
            accessibilityHint={fmt('lift.howTo.a11y.hint', { machine: row.name })}
            onPress={() => setSetupPick({ variant: row.variantId, open: !setupOpen })}
            style={{ minHeight: GYM_TARGET, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}
          >
            <Icon name={setupOpen ? 'expand_less' : 'expand_more'} size={22} color={t.accent} />
            <Text style={[label, { color: t.accent, flexShrink: 1 }]}>
              {setupOpen ? copy['lift.howTo.expanded'] : copy['lift.howTo.collapsed']}
            </Text>
          </Pressable>
          {setupOpen
            ? info.cues.map((c) => (
                <Text key={c} style={[body, { color: t.text }]}>
                  {c}
                </Text>
              ))
            : null}
        </>
      ) : null}
    </View>
  );
}
