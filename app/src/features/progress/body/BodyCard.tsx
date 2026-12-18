/**
 * Progress › Body (P10, design 2026-12-02-p10-body-tracking §2): the waist trend, plus a line for
 * each other site the user has measured, in the user's unit. "Measure" opens the instruction card
 * and two readings per site (a third when they're more than 1 cm apart); the average is saved.
 * Plain numbers and dots only: no bands, ratios, targets, body fat or colour by value (#430 §1).
 * Shown only when the server announces `bodyMeasurements`.
 */
import { useCallback, useState } from 'react';
import { count } from 'drizzle-orm';
import { useFocusEffect, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Units } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { ChartFrame, type ChartRow } from '@/ui/ChartFrame';
import { Icon } from '@/ui/Icon';
import { averageOf, measurementsBetween, needsThird, saveMeasurement } from './data';
import { pfmt, photoCopy } from './photos/copy';
import { photosOn, photosSupported, reconcilePhotos, setPhotosOn } from './photos/data';
import { bodyPhotos } from './photos/schema';
import type { BodyMeasurementRow } from './schema';
import { BODY_FIELDS, type BodyField } from './sites';
import { bodyUnit, shown, toCm } from './units';
import { shortDate } from '../logic';
import { useUnitPrefs } from '@/units/display';
import { lengthText } from '@/units/weight';

/** How far back the trend reads. */
const TREND_DAYS = 365;

export const bodyCopy = {
  title: 'Body',
  measure: 'Measure',
  empty: 'Measure your waist every 2 weeks, the same way each time. Changes under about 2 cm are usually measuring noise.',
  how: [
    'Find the midpoint between your lowest rib and the top of your hip bone, about just above your belly button.',
    'Measure in the morning before eating, standing relaxed, at the end of a normal breath out.',
    'Keep the tape level and snug, not pressing in. Take two readings; Nokaru saves the average.',
  ],
  reading: '{site}, reading {n} ({unit})',
  third: 'Those two are more than 1 cm apart. Add a third?',
  second: 'Add a second {site} reading to save it.',
  trackMore: 'Also measure',
  armSide: 'Which arm? Keep the same one each time.',
  left: 'Left',
  right: 'Right',
  save: 'Save',
  cancel: 'Cancel',
  invalid: 'Check the numbers: each is between {lo} and {hi} {unit}.',
  spoken: '{site}: {count} {measurements}, latest {value} {unit}, first {first} {unit}',
} as const;

export const SITE_LABEL: Record<BodyField, string> = { waistCm: 'Waist', hipsCm: 'Hips', chestCm: 'Chest', armCm: 'Upper arm', thighCm: 'Thigh' };

const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));
const unitOf = bodyUnit;
const parse = (s: string) => {
  const v = Number(s.replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(v) && v > 0 ? v : null;
};
const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * The card only: "Measure" asks the screen to open MeasureSheet, which ProgressScreen renders last
 * in the screen, so it covers the screen and not just this card (QA 2 on #469).
 */
export function BodyCard({ db, today, units, onMeasure, onPhotosSetup }: { db: Db; today: string; units: Units; onMeasure: () => void; onPhotosSetup: () => void }) {
  const announced = useAppConfig((s) => s.bodyMeasurements);
  if (!announced) return null;
  return <Body db={db} today={today} units={units} onMeasure={onMeasure} onPhotosSetup={onPhotosSetup} />;
}

function Body({ db, today, units, onMeasure, onPhotosSetup }: { db: Db; today: string; units: Units; onMeasure: () => void; onPhotosSetup: () => void }) {
  const { t } = useTheme();
  const rows = useLive(() => measurementsBetween(db, minusDays(today, TREND_DAYS), today), [db, today], ['body_measurements']);
  const sites = BODY_FIELDS.filter((k) => k === 'waistCm' || rows.some((r) => r[k] != null));
  return (
    <View testID="body-card" style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, flex: 1 }]}>
          {bodyCopy.title}
        </Text>
        <Button variant="secondary" icon="straighten" title={bodyCopy.measure} onPress={onMeasure} />
      </View>
      {rows.length === 0 ? <Text style={[caption, { color: t.muted }]}>{bodyCopy.empty}</Text> : sites.map((k) => <SiteTrend key={k} site={k} rows={rows} units={units} />)}
      <PhotosEntry db={db} onSetup={onPhotosSetup} />
    </View>
  );
}

/**
 * Progress photos (P10 PR B, design §4): off until turned on, after a sheet that says in plain words
 * where they're kept. The sheet is PhotosSetupSheet, which ProgressScreen renders at screen level.
 * Hidden where the build has no photo module.
 */
function PhotosEntry({ db, onSetup }: { db: Db; onSetup: () => void }) {
  const { t } = useTheme();
  const router = useRouter();
  const [on, setOn] = useState(photosOn);
  // Turned on in the setup sheet, off on the photos screen, or by a sign-out: read again on focus
  useFocusEffect(
    useCallback(() => {
      // A sign-out elsewhere may have deleted the files: drop their rows before counting
      reconcilePhotos(db);
      setOn(photosOn());
    }, [db]),
  );
  const photos = useLive(() => (on ? (db.select({ n: count() }).from(bodyPhotos).get()?.n ?? 0) : 0), [db, on], ['body_photos']);
  if (!photosSupported()) return null;
  const title = on && photos > 0 ? pfmt(photoCopy.entryOn, { count: photos }) : photoCopy.entry;
  return (
    <Pressable testID="body-photos-entry" accessibilityRole="button" onPress={() => (on ? router.push('/body-photos') : onSetup())} style={[styles.entry, { backgroundColor: t.surface2 }]}>
      <Text style={[body, { color: t.text, flex: 1 }]}>{title}</Text>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

/** The opt-in sheet for progress photos, at screen level (ProgressScreen). */
export function PhotosSetupSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTheme();
  const router = useRouter();
  return (
    <AdaptiveSheet open onClose={onClose} cover="bottom" inner="side" title={photoCopy.setupTitle} testID="body-photos-setup">
      <View style={{ gap: 10 }}>
        {photoCopy.setupLines.map((line) => (
          <Text key={line} style={[body, { color: t.text }]}>
            {line}
          </Text>
        ))}
        <Button
          title={photoCopy.turnOn}
          onPress={() => {
            setPhotosOn(true);
            onClose();
            router.push('/body-photos');
          }}
        />
        <Button variant="plain" title={photoCopy.notNow} onPress={onClose} />
      </View>
    </AdaptiveSheet>
  );
}

function SiteTrend({ site, rows, units }: { site: BodyField; rows: readonly BodyMeasurementRow[]; units: Units }) {
  const { t } = useTheme();
  const showBoth = useUnitPrefs().showBoth;
  const points = rows.filter((r) => r[site] != null).slice(-12);
  if (points.length === 0) return null;
  const vals = points.map((r) => r[site] as number);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const H = 32;
  const unit = unitOf(units);
  const prefs = { units, showBoth };
  const summary = fmt(bodyCopy.spoken, { site: SITE_LABEL[site], count: vals.length, measurements: vals.length === 1 ? 'measurement' : 'measurements', value: shown(vals[vals.length - 1], units), first: shown(vals[0], units), unit });
  // Every measurement of the site, oldest first, under "Show as list" (ChartFrame)
  const list: ChartRow[] = points.map((r) => ({ key: r.localDate, label: shortDate(r.localDate), value: lengthText(r[site] as number, prefs) }));
  return (
    <ChartFrame testID={`body-trend-${site}`} bare title={SITE_LABEL[site]} summary={summary} rows={list}>
      <View style={[styles.spark, { height: H }]}>
        {vals.map((v, i) => (
          <View key={points[i].localDate} style={styles.slot}>
            <View style={[styles.dot, { bottom: hi === lo ? H / 2 - 3 : ((v - lo) / (hi - lo)) * (H - 6), backgroundColor: t.muted }]} />
          </View>
        ))}
      </View>
    </ChartFrame>
  );
}

/** The Measure sheet, rendered by ProgressScreen at screen level (cover: a bottom sheet; wide: a side sheet). */
export function MeasureSheet({ db, today, units, onClose }: { db: Db; today: string; units: Units; onClose: () => void }) {
  const { t } = useTheme();
  const [rows] = useState(() => measurementsBetween(db, minusDays(today, TREND_DAYS), today));
  const unit = unitOf(units);
  const [sites, setSites] = useState<BodyField[]>(() => BODY_FIELDS.filter((k) => k === 'waistCm' || rows.some((r) => r[k] != null)));
  const [readings, setReadings] = useState<Record<string, string[]>>({});
  const knownSide = [...rows].reverse().find((r) => r.armSide)?.armSide ?? null;
  const [side, setSide] = useState<'left' | 'right' | null>(knownSide);
  const [error, setError] = useState(false);

  const parsed = (k: BodyField, n: number) => (readings[k] ?? []).slice(0, n).map(parse).filter((v): v is number => v !== null);
  const wantsThird = (k: BodyField) => {
    const [a, b] = parsed(k, 2);
    return a !== undefined && b !== undefined && needsThird(toCm(a, units), toCm(b, units));
  };
  // Only the fields on screen count: a third reading hidden again (the two now agree) is left out
  const valuesOf = (k: BodyField) => parsed(k, wantsThird(k) ? 3 : 2);
  const ready = sites.filter((k) => valuesOf(k).length >= 2);
  // A site with one reading is never dropped silently: Save waits for its second
  const waiting = sites.filter((k) => (readings[k] ?? []).some((r) => r.trim() !== '') && valuesOf(k).length < 2);
  const canSave = ready.length > 0 && waiting.length === 0 && (!ready.includes('armCm') || side !== null);
  const set = (k: BodyField, i: number, v: string) => setReadings((r) => ({ ...r, [k]: Object.assign([...(r[k] ?? ['', '', ''])], { [i]: v.replace(/[^0-9.,]/g, '').slice(0, 6) }) }));

  const save = () => {
    const values = Object.fromEntries(ready.map((k) => [k, toCm(averageOf(valuesOf(k)), units)]));
    try {
      saveMeasurement(db, { localDate: today, measuredAt: new Date(now()).toISOString(), values, armSide: ready.includes('armCm') ? side : undefined });
      onClose();
    } catch {
      setError(true);
    }
  };

  return (
    <AdaptiveSheet open onClose={onClose} cover="bottom" inner="side" title={bodyCopy.measure} testID="body-measure-sheet">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12 }}>
        <View testID="body-how" style={{ gap: 6 }}>
          {bodyCopy.how.map((line) => (
            <Text key={line} style={[caption, { color: t.text }]}>
              {line}
            </Text>
          ))}
        </View>
        {sites.map((k) => (
          <View key={k} style={{ gap: 6 }}>
            <Text style={[label, { color: t.muted }]}>{SITE_LABEL[k]}</Text>
            <View style={styles.inputs}>
              {[0, 1, ...(wantsThird(k) ? [2] : [])].map((i) => (
                <TextInput
                  key={i}
                  testID={`body-${k}-${i}`}
                  accessibilityLabel={fmt(bodyCopy.reading, { site: SITE_LABEL[k], n: i + 1, unit })}
                  value={readings[k]?.[i] ?? ''}
                  onChangeText={(v) => set(k, i, v)}
                  keyboardType="decimal-pad"
                  placeholder={unit}
                  placeholderTextColor={t.muted}
                  style={[body, styles.input, { color: t.text, borderColor: t.inputBorder }]}
                />
              ))}
            </View>
            {wantsThird(k) ? <Text style={[caption, { color: t.muted }]}>{bodyCopy.third}</Text> : null}
            {waiting.includes(k) ? <Text style={[caption, { color: t.text }]}>{fmt(bodyCopy.second, { site: SITE_LABEL[k] })}</Text> : null}
            {k === 'armCm' && !knownSide ? (
              <View accessibilityRole="radiogroup" accessibilityLabel={bodyCopy.armSide} style={{ gap: 6 }}>
                <Text style={[caption, { color: t.text }]}>{bodyCopy.armSide}</Text>
                <View style={styles.inputs}>
                  {(['left', 'right'] as const).map((s) => (
                    <Pressable key={s} testID={`body-arm-${s}`} accessibilityRole="radio" accessibilityState={{ checked: side === s }} onPress={() => setSide(s)} style={[styles.chip, { backgroundColor: side === s ? t.surfaceHi : t.surface2 }]}>
                      <Text style={[body, { color: t.text }]}>{bodyCopy[s]}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ))}
        {BODY_FIELDS.some((k) => !sites.includes(k)) ? (
          <View style={{ gap: 6 }}>
            <Text style={[label, { color: t.muted }]}>{bodyCopy.trackMore}</Text>
            <View style={[styles.inputs, { flexWrap: 'wrap' }]}>
              {BODY_FIELDS.filter((k) => !sites.includes(k)).map((k) => (
                <Pressable key={k} testID={`body-add-${k}`} accessibilityRole="button" onPress={() => setSites((s) => [...s, k])} style={[styles.chip, { backgroundColor: t.surface2 }]}>
                  <Text style={[body, { color: t.text }]}>{SITE_LABEL[k]}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {fmt(bodyCopy.invalid, { lo: shown(20, units), hi: shown(250, units), unit })}
          </Text>
        ) : null}
        <Button title={bodyCopy.save} disabled={!canSave} onPress={save} />
        <Button variant="plain" title={bodyCopy.cancel} onPress={onClose} />
      </ScrollView>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  spark: { flexDirection: 'row', alignItems: 'stretch', gap: 4 },
  slot: { flex: 1, position: 'relative' },
  dot: { position: 'absolute', left: '50%', marginLeft: -3, width: 6, height: 6, borderRadius: 3 },
  inputs: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12 },
  entry: { minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14, justifyContent: 'center' },
});
