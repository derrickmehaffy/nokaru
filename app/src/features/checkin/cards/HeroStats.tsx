/**
 * The hero (the trend's change this week, "since you started", the rate line) and the stats
 * (spec §8.5): average calories and protein days with 7-day bars and a target tick, average steps
 * (only with a steps source), active minutes of 150 (information only), strength and bonus
 * sessions, and days logged. A stat with no data reads `checkin.stat.noData`.
 */
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatWeight, type LossRateResult, type Units } from '@nokaru/shared';

import { foodIdeasHidden } from '@/features/foods/foodIdeas';
import { HERO_MAX_SCALE } from '@/features/today/logic';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, display, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { cfmt, checkinCopy } from '../copy';
import type { CheckInStats } from '../inputs';
import { Card, groupThousands, MiniBars, signedWeight, signedWeightOther } from './ui';
import { spokenText, useUnitPrefs } from '@/units/display';
import { weightText } from '@/units/weight';

/** Under this change (in the shown units) the hero says "about the same". */
const SAME_UNDER = 0.1;

const inUnits = (kg: number, units: Units) => Number(formatWeight(Math.abs(kg), units).split(' ')[0]);

/** One decimal, always (QA): "1.7" from 1.667, "1.0" from 1. */
const pct = (x: number) => x.toFixed(1);

/**
 * The rate line. `rebuilding`: a gap of a week or more ended in the last 3 weeks (today/comingBack.ts,
 * coming-back.md C1), so "not enough data" says the picture is rebuilding instead.
 */
export function rateLine(rate: LossRateResult, units: Units, rebuilding = false, showBoth = false): string {
  if (rate.status === 'tooEarly') return checkinCopy['checkin.rate.tooEarly'];
  if (rate.status === 'notEnoughData') return checkinCopy[rebuilding ? 'checkin.rate.rebuilding' : 'checkin.rate.notEnough'];
  // Each sign comes from its rounded value: a rate that rounds to zero reads "0.0", never "−0.0"
  const p = pct(Math.abs(rate.lossPctPerWeek));
  const w = weightText(Math.abs(rate.lossKgPerWeek), { units, showBoth });
  const signed = (text: string, value: number) => (value < 0 && !/^0\.0\b/.test(text) ? `−${text}` : text);
  return cfmt('checkin.rate.value', { pct: signed(p, rate.lossPctPerWeek), w: signed(w, rate.lossKgPerWeek) });
}

export function HeroCard({
  stats,
  rate,
  units,
  onTrack,
  atGoal,
  rebuilding = false,
  steady = null,
  edHeld = false,
  breakHeld = false,
}: {
  stats: CheckInStats;
  rate: LossRateResult;
  units: Units;
  /** The decision found the pace steady (`offer.onTrack`, the optional line). */
  onTrack: boolean;
  /** The trend is at or below the goal (`offer.atGoal`, Research #525): no change is suggested. */
  atGoal?: boolean;
  /** Back after a gap (coming-back.md C1): the rate line explains the rebuild, with the breaks line. */
  rebuilding?: boolean;
  /**
   * Maintenance mode (maintenance.md §5): the steady range, and whether the decision found the trend
   * in it (`steady`). No loss wording then: the rate and "since you started" lines give way to the range.
   */
  steady?: { lowKg: number; highKg: number; inBand: boolean } | null;
  /** #1049: the eating-disorder setting held back the week's offer (`offer.edSafe`, a calm line). */
  edHeld?: boolean;
  /**
   * pauses.md §3a: a planned break is in the last 3 weeks (`offer.paused`, a calm line in place of the
   * held-offer lines). A rate the break left without enough weigh-ins isn't asked for either.
   */
  breakHeld?: boolean;
}) {
  const { t } = useTheme();
  const showBoth = useUnitPrefs().showBoth;
  const change = stats.trendChangeKg;
  const heroLine =
    change === null
      ? checkinCopy['checkin.stat.noData']
      : inUnits(change, units) < SAME_UNDER
        ? checkinCopy['checkin.hero.same']
        : cfmt(change < 0 ? 'checkin.hero.down' : 'checkin.hero.up', { w: weightText(Math.abs(change), { units, showBoth }) });
  return (
    <Card testID="card-hero" tone="surfaceHi" style={{ borderWidth: 1, borderColor: t.accentSoft }}>
      {change !== null ? (
        // Shown only: the hero line below says it in words. accessible={false} doesn't hide a Text on Android
        <Text
          accessible={false}
          importantForAccessibility="no"
          accessibilityElementsHidden
          maxFontSizeMultiplier={HERO_MAX_SCALE}
          style={[display, { color: t.accent }]}
        >
          {signedWeight(change, units)}
        </Text>
      ) : null}
      {/* Show both: the other system on its own muted line, so the big figure never wraps mid-bracket (QA 2 on #904) */}
      {change !== null && showBoth ? (
        <Text testID="card-hero-other" accessible={false} importantForAccessibility="no" accessibilityElementsHidden style={[label, { color: t.muted }]}>
          {signedWeightOther(change, units)}
        </Text>
      ) : null}
      <Text accessibilityLabel={spokenText(heroLine)} style={[styles.heroLine, { color: t.text }]}>
        {heroLine}
      </Text>
      {steady ? (
        <Text testID="checkin-steady-band" style={[label, { color: t.muted }]}>
          {cfmt('checkin.steady.band', { low: weightText(steady.lowKg, { units, showBoth }), high: weightText(steady.highKg, { units, showBoth }) })}
        </Text>
      ) : (
        <>
          {stats.sinceStartKg !== null ? (
            <Text accessibilityLabel={spokenText(cfmt('checkin.hero.sub', { w: signedWeight(stats.sinceStartKg, units, showBoth) }))} style={[label, { color: t.muted }]}>
              {cfmt('checkin.hero.sub', { w: signedWeight(stats.sinceStartKg, units, showBoth) })}
            </Text>
          ) : null}
          {breakHeld && rate.status === 'notEnoughData' ? null : (
            <Text testID="checkin-rate-line" accessibilityLabel={spokenText(rateLine(rate, units, rebuilding, showBoth))} style={[label, { color: t.muted }]}>
              {rateLine(rate, units, rebuilding, showBoth)}
            </Text>
          )}
        </>
      )}
      {!steady && rebuilding && rate.status === 'notEnoughData' ? (
        <Text testID="checkin-rate-breaks" style={[label, { color: t.muted }]}>
          {checkinCopy['checkin.rate.breaks']}
        </Text>
      ) : null}
      {onTrack ? <Text style={[label, { color: t.muted }]}>{checkinCopy['offer.onTrack']}</Text> : null}
      {steady?.inBand ? (
        <Text testID="checkin-steady" style={[label, { color: t.muted }]}>
          {checkinCopy['offer.steady.inBand']}
        </Text>
      ) : null}
      {breakHeld ? (
        <Text testID="checkin-break-held" style={[label, { color: t.muted }]}>
          {checkinCopy['offer.paused']}
        </Text>
      ) : null}
      {edHeld && !breakHeld ? (
        <Text testID="checkin-ed-held" style={[label, { color: t.muted }]}>
          {checkinCopy['offer.edSafe']}
        </Text>
      ) : null}
      {atGoal ? (
        <Text testID="checkin-at-goal" style={[label, { color: t.muted }]}>
          {checkinCopy['offer.atGoal']}
        </Text>
      ) : null}
    </Card>
  );
}

function StatRow({ icon, color, name, line, bars }: { icon: string; color: string; name: string; line: string; bars?: ReactNode }) {
  const { t } = useTheme();
  // With no data every row shows the same line and its icon is hidden: say which stat it is
  const empty = line === checkinCopy['checkin.stat.noData'];
  return (
    <View
      testID={`stat-${name}`}
      accessible={empty}
      accessibilityLabel={empty ? cfmt('checkin.stat.noData.spoken', { name }) : undefined}
      style={styles.row}
    >
      <Icon name={icon} size={20} color={color} />
      <Text style={[body, styles.flex, { color: t.text }]}>{line}</Text>
      {bars}
    </View>
  );
}

export function StatsCard({
  stats,
  showSteps,
  targets,
  water,
}: {
  stats: CheckInStats;
  /** The week's water (device-local, read-only); the row shows only in a week with some logged. */
  water?: { avgMl: number | null; daily: readonly (number | null)[]; goalMl: number; amount: (ml: number) => string } | null;
  /** Only with a steps source (PR ruling: hidden while there is none). */
  showSteps: boolean;
  targets: { calories: number; proteinDayG: number };
}) {
  const { t } = useTheme();
  const none = checkinCopy['checkin.stat.noData'];
  const sessions = stats.strength + stats.bonus;
  // E5's line, hidden with the other food suggestions while the eating-disorder setting is on
  const foodHidden = useProfile((s) => foodIdeasHidden(s.profile));
  return (
    <Card testID="card-stats">
      <StatRow
        icon="local_fire_department"
        name={checkinCopy['checkin.stat.name.kcal']}
        color={t.accent}
        line={stats.avgKcal === null ? none : cfmt('checkin.stat.kcal', { n: groupThousands(stats.avgKcal) })}
        bars={stats.avgKcal === null ? null : <MiniBars values={stats.daily.kcal} target={targets.calories} color={t.accent} />}
      />
      <StatRow
        icon="egg_alt"
        name={checkinCopy['checkin.stat.name.protein']}
        color={t.protein}
        line={stats.proteinDays.of === 0 ? none : cfmt('checkin.stat.protein', { n: stats.proteinDays.reached, m: stats.proteinDays.of })}
        bars={stats.proteinDays.of === 0 ? null : <MiniBars values={stats.daily.proteinG} target={targets.proteinDayG} color={t.protein} />}
      />
      {showSteps ? (
        <StatRow
          icon="directions_walk"
          name={checkinCopy['checkin.stat.name.steps']}
          color={t.steps}
          line={stats.avgSteps === null ? none : cfmt('checkin.stat.steps', { n: groupThousands(stats.avgSteps) })}
        />
      ) : null}
      {water && water.avgMl != null ? (
        <StatRow
          icon="water_drop"
          name={checkinCopy['checkin.stat.name.water']}
          color={t.steps}
          line={cfmt('checkin.stat.water', { amount: water.amount(water.avgMl) })}
          bars={<MiniBars values={water.daily} target={water.goalMl} color={t.steps} />}
        />
      ) : null}
      <StatRow
        icon="timer"
        name={checkinCopy['checkin.stat.name.active']}
        color={t.muted}
        line={sessions === 0 && stats.activeMinutes === 0 ? none : cfmt('checkin.stat.active', { n: stats.activeMinutes })}
      />
      <StatRow
        icon="fitness_center"
        name={checkinCopy['checkin.stat.name.strength']}
        color={t.accent}
        line={sessions === 0 ? none : cfmt('checkin.stat.strength', { n: stats.strength, b: stats.bonus })}
      />
      <StatRow
        icon="edit_calendar"
        name={checkinCopy['checkin.stat.name.logged']}
        color={t.muted}
        line={stats.loggedDays === 0 ? none : cfmt('checkin.stat.logged', { n: stats.loggedDays })}
      />
      {foodHidden ? null : (
        <Text testID="checkin-logged-info" style={[label, { color: t.muted, paddingLeft: 28 }]}>
          {checkinCopy['checkin.stat.logged.info']}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  heroLine: { fontFamily: fonts.body600, fontSize: 18, lineHeight: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 40, borderRadius: radii.md },
  flex: { flex: 1, flexShrink: 1 },
});
