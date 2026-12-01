import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { and, asc, between, isNull } from "drizzle-orm";

import type { Db } from "@/data/db";
import { dayOffsBetween } from "@/data/queries";
import { useLive } from "@/data/live";
import { mealEntries } from "@/data/schema";
import { longDay, monthDay } from "@/features/history/logic";
import { mealDays } from "@/features/history/queries";
import {
  dailyTargets,
  groupThousands,
  SLOT_LABEL,
  timeLabel,
} from "@/features/today/logic";
import { useLocalDate } from "@/features/today/useTodayData";
import { deviceTimeZone } from "@/setup/profile";
import { useProfile } from "@/state/profile";
import { useTheme } from "@/theme/ThemeProvider";
import { radii } from "@/theme/tokens";
import { body, caption, fonts, label, sectionLabel } from "@/theme/type";
import { Icon } from "@/ui/Icon";
import { ScreenHeader } from "@/ui/ScreenHeader";
import {
  nutrientRows,
  nutrientsOf,
  periodBounds,
  periodDates,
  periodStats,
  PERIODS,
  shiftPeriod,
  type Period,
} from "./logic";

export const nutritionCopy = {
  title: "Nutrition",
  day: "Day",
  week: "Week",
  month: "Month",
  prev: "Previous {period}",
  next: "Next {period}",
  calories: "Calories",
  protein: "Protein",
  eaten: "{n} kcal eaten",
  estimating: "Some meals are still being estimated",
  target: "target {n}",
  avgKcal: "Avg {n} kcal a day",
  avgProtein: "Avg {n} g a day",
  proteinDay: "{n} g of {t} g",
  kcalDays: "On target {at} · under {under} · over {over}",
  proteinDays: "Protein days {n} of {m}",
  total: "Total {n} {unit} over {d} counted days",
  totalOne: "Total {n} {unit} over 1 counted day",
  none: "Nothing counted yet in this {period}.",
  counted: "Today, days off and days still being estimated aren’t counted.",
  daysOff: "{n} days off",
  dayOff: "1 day off",
  meals: "Meals",
  noMeals: "No meals logged.",
  mealLine: "{kcal} · {protein} g protein",
  mealEstimating: "Estimating…",
  nutrients: "From labels",
  nutrientLine: "{total} · from {n} of {m} meals",
} as const;
const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

function mealsBetween(db: Db, from: string, to: string) {
  return db
    .select()
    .from(mealEntries)
    .where(
      and(
        isNull(mealEntries.deletedAt),
        between(mealEntries.localDate, from, to),
      ),
    )
    .orderBy(asc(mealEntries.eatenAt))
    .all();
}

/** "Mon, Nov 30" / "Nov 23 – Nov 29" / "November 2026". */
export function periodLabel(period: Period, date: string): string {
  if (period === "day") return longDay(date);
  const { from, to } = periodBounds(period, date);
  if (period === "week") return `${monthDay(from)} – ${monthDay(to)}`;
  const [y, m] = from.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/**
 * Nutrition details (owner request): calories and protein for a day, a week or a month against
 * the targets, days on target and protein days, the day's meals one by one, and label nutrients
 * only where meals carry them. Opened from Progress or by tapping Today's total.
 */
export function NutritionScreen({
  db,
  initialPeriod = "day",
  initialDate,
}: {
  db: Db;
  initialPeriod?: Period;
  initialDate?: string;
}) {
  const { t } = useTheme();
  const router = useRouter();
  const profile = useProfile((s) => s.profile);
  const tz = profile?.timezone ?? deviceTimeZone();
  const today = useLocalDate(tz);
  const start =
    profile?.startDate && profile.startDate <= today
      ? profile.startDate
      : today;
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const [date, setDate] = useState(
    initialDate && initialDate <= today ? initialDate : today,
  );

  const { from, to } = periodBounds(period, date);
  const meals = useLive(
    () => mealsBetween(db, from, to),
    [db, from, to],
    ["meal_entries"],
  );
  const aggregates = useLive(
    () => new Map(mealDays(db, from, to).map((d) => [d.localDate, d])),
    [db, from, to],
    ["meal_entries"],
  );
  const dayOffs = useLive(
    () => new Set(dayOffsBetween(db, from, to)),
    [db, from, to],
    ["day_offs"],
  );

  const dates = periodDates(period, date, today, start);
  const kcalTargetOf = (d: string) =>
    profile ? (dailyTargets(profile, d)?.calories ?? null) : null;
  const proteinTarget = profile
    ? (dailyTargets(profile, date > today ? today : date)?.proteinG ?? null)
    : null;
  const stats = periodStats(
    dates,
    aggregates,
    dayOffs,
    kcalTargetOf,
    proteinTarget,
  );
  const periodMeals = meals.filter(
    (m) => dates.includes(m.localDate) && !dayOffs.has(m.localDate),
  );
  const nutrients = nutrientRows(periodMeals.map(nutrientsOf));
  const isLast = periodBounds(period, today).from === from;
  const word = nutritionCopy[period].toLowerCase();

  // The day: what was eaten so far, estimating or not
  const dayKcal =
    period === "day" ? meals.reduce((a, m) => a + (m.calories ?? 0), 0) : 0;
  const dayProtein =
    period === "day" ? meals.reduce((a, m) => a + (m.proteinG ?? 0), 0) : 0;
  const dayEstimating =
    period === "day" && meals.some((m) => m.calories == null);
  const dayTarget = kcalTargetOf(date);

  const totalLine = (n: number, unit: string) =>
    stats.counted === 1
      ? fill(nutritionCopy.totalOne, { n: groupThousands(Math.round(n)), unit })
      : fill(nutritionCopy.total, {
          n: groupThousands(Math.round(n)),
          unit,
          d: stats.counted,
        });

  return (
    <View testID="nutrition" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={nutritionCopy.title} back />
      <ScrollView contentContainerStyle={styles.content}>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Period"
          style={[styles.tabs, { backgroundColor: t.surface2 }]}
        >
          {PERIODS.map((p) => {
            const on = p === period;
            return (
              <Pressable
                key={p}
                testID={`nutrition-tab-${p}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => setPeriod(p)}
                style={[styles.tab, on && { backgroundColor: t.surfaceHi }]}
              >
                <Text
                  style={[
                    label,
                    {
                      color: on ? t.text : t.muted,
                      fontFamily: on ? fonts.body600 : fonts.body500,
                    },
                  ]}
                >
                  {nutritionCopy[p]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.nav}>
          <Pressable
            testID="nutrition-prev"
            accessibilityRole="button"
            accessibilityLabel={fill(nutritionCopy.prev, { period: word })}
            accessibilityState={{ disabled: from <= start }}
            disabled={from <= start}
            onPress={() => setDate(shiftPeriod(period, date, -1))}
            style={styles.arrow}
          >
            <Icon
              name="chevron_left"
              size={24}
              color={from <= start ? t.muted : t.text}
            />
          </Pressable>
          <Text
            testID="nutrition-period"
            accessibilityRole="header"
            style={[body, styles.navLabel, { color: t.text }]}
          >
            {periodLabel(period, date)}
          </Text>
          <Pressable
            testID="nutrition-next"
            accessibilityRole="button"
            accessibilityLabel={fill(nutritionCopy.next, { period: word })}
            accessibilityState={{ disabled: isLast }}
            disabled={isLast}
            onPress={() => {
              const next = shiftPeriod(period, date, 1);
              setDate(next > today ? today : next);
            }}
            style={styles.arrow}
          >
            <Icon
              name="chevron_right"
              size={24}
              color={isLast ? t.muted : t.text}
            />
          </Pressable>
        </View>

        {/* Calories */}
        <View
          testID="nutrition-kcal"
          style={[styles.card, { backgroundColor: t.surface }]}
        >
          <Text
            accessibilityRole="header"
            style={[sectionLabel, { color: t.muted }]}
          >
            {nutritionCopy.calories}
          </Text>
          {period === "day" ? (
            <>
              <Text style={[styles.big, { color: t.text }]}>
                {fill(nutritionCopy.eaten, {
                  n: groupThousands(Math.round(dayKcal)),
                })}
              </Text>
              {dayTarget != null ? (
                <Text style={[label, { color: t.muted }]}>
                  {fill(nutritionCopy.target, { n: groupThousands(dayTarget) })}
                </Text>
              ) : null}
              {dayEstimating ? (
                <Text style={[caption, { color: t.muted }]}>
                  {nutritionCopy.estimating}
                </Text>
              ) : null}
            </>
          ) : stats.kcal.avg == null ? (
            <Text style={[body, { color: t.muted }]}>
              {fill(nutritionCopy.none, { period: word })}
            </Text>
          ) : (
            <>
              <Text style={[styles.big, { color: t.text }]}>
                {fill(nutritionCopy.avgKcal, {
                  n: groupThousands(Math.round(stats.kcal.avg)),
                })}
              </Text>
              {stats.kcal.avgTarget != null ? (
                <Text style={[label, { color: t.muted }]}>
                  {fill(nutritionCopy.target, {
                    n: groupThousands(Math.round(stats.kcal.avgTarget)),
                  })}
                </Text>
              ) : null}
              {stats.kcal.avgTarget != null ? (
                <Text
                  testID="nutrition-kcal-days"
                  style={[label, { color: t.text }]}
                >
                  {fill(nutritionCopy.kcalDays, {
                    at: stats.kcal.at,
                    under: stats.kcal.under,
                    over: stats.kcal.over,
                  })}
                </Text>
              ) : null}
              <Text style={[caption, { color: t.muted }]}>
                {totalLine(stats.kcal.total, "kcal")}
              </Text>
            </>
          )}
        </View>

        {/* Protein */}
        <View
          testID="nutrition-protein"
          style={[styles.card, { backgroundColor: t.surface }]}
        >
          <Text
            accessibilityRole="header"
            style={[sectionLabel, { color: t.muted }]}
          >
            {nutritionCopy.protein}
          </Text>
          {period === "day" ? (
            <Text style={[styles.big, { color: t.text }]}>
              {proteinTarget != null
                ? fill(nutritionCopy.proteinDay, {
                    n: Math.round(dayProtein),
                    t: Math.round(proteinTarget),
                  })
                : `${Math.round(dayProtein)} g`}
            </Text>
          ) : stats.protein.avg == null ? (
            <Text style={[body, { color: t.muted }]}>
              {fill(nutritionCopy.none, { period: word })}
            </Text>
          ) : (
            <>
              <Text style={[styles.big, { color: t.text }]}>
                {fill(nutritionCopy.avgProtein, {
                  n: Math.round(stats.protein.avg),
                })}
              </Text>
              {proteinTarget != null ? (
                <Text style={[label, { color: t.muted }]}>
                  {fill(nutritionCopy.target, {
                    n: `${Math.round(proteinTarget)} g`,
                  })}
                </Text>
              ) : null}
              {stats.protein.of > 0 ? (
                <Text
                  testID="nutrition-protein-days"
                  style={[label, { color: t.text }]}
                >
                  {fill(nutritionCopy.proteinDays, {
                    n: stats.protein.reached,
                    m: stats.protein.of,
                  })}
                </Text>
              ) : null}
              <Text style={[caption, { color: t.muted }]}>
                {totalLine(stats.protein.total, "g")}
              </Text>
            </>
          )}
        </View>

        {/* Label nutrients: only what meals carry, never a goal */}
        {nutrients.length > 0 ? (
          <View
            testID="nutrition-nutrients"
            style={[styles.card, { backgroundColor: t.surface }]}
          >
            <Text
              accessibilityRole="header"
              style={[sectionLabel, { color: t.muted }]}
            >
              {nutritionCopy.nutrients}
            </Text>
            {nutrients.map((n) => (
              <View key={n.key} testID={`nutrient-${n.key}`} style={styles.row}>
                <Text style={[body, { color: t.text, flex: 1 }]}>{n.name}</Text>
                <Text style={[label, { color: t.muted }]}>
                  {fill(nutritionCopy.nutrientLine, {
                    total: `${groupThousands(Math.round(n.total))} ${n.unit}`,
                    n: n.from,
                    m: n.of,
                  })}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {period !== "day" ? (
          <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
            {[
              nutritionCopy.counted,
              stats.daysOff === 1
                ? nutritionCopy.dayOff
                : stats.daysOff > 1
                  ? fill(nutritionCopy.daysOff, { n: stats.daysOff })
                  : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </Text>
        ) : (
          <View
            testID="nutrition-meals"
            style={[styles.card, { backgroundColor: t.surface }]}
          >
            <Text
              accessibilityRole="header"
              style={[sectionLabel, { color: t.muted }]}
            >
              {nutritionCopy.meals}
            </Text>
            {meals.length === 0 ? (
              <Text style={[body, { color: t.muted }]}>
                {nutritionCopy.noMeals}
              </Text>
            ) : null}
            {meals.map((m) => (
              <Pressable
                key={m.clientId}
                testID={`nutrition-meal-${m.clientId}`}
                accessibilityRole="link"
                onPress={() => router.push(`/meal/${m.clientId}` as Href)}
                style={styles.meal}
              >
                <Text style={[caption, { color: t.muted }]}>
                  {SLOT_LABEL[m.slot]} · {timeLabel(m.eatenAt, tz)}
                </Text>
                <Text
                  style={[body, { color: t.text, fontFamily: fonts.body500 }]}
                >
                  {m.description}
                </Text>
                <Text style={[label, { color: t.muted }]}>
                  {m.calories == null
                    ? nutritionCopy.mealEstimating
                    : fill(nutritionCopy.mealLine, {
                        kcal: `${groupThousands(m.calories)} kcal`,
                        protein: Math.round(m.proteinG ?? 0),
                      })}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 48, gap: 12 },
  tabs: { flexDirection: "row", borderRadius: radii.full, padding: 4, gap: 4 },
  tab: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  nav: { flexDirection: "row", alignItems: "center", gap: 4 },
  navLabel: { flex: 1, textAlign: "center", fontFamily: fonts.body600 },
  arrow: {
    minWidth: 48,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  card: { borderRadius: radii.lg, padding: 16, gap: 6 },
  big: { fontFamily: fonts.numeral700, fontSize: 22, lineHeight: 28 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    flexWrap: "wrap",
  },
  meal: { minHeight: 48, paddingVertical: 8, gap: 2 },
});
