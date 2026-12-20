/**
 * Settings › Gym › Import history (#955): pick a Strong or Hevy export, say Strong's unit, match the
 * file's lift names to ours (or skip them), then import with progress and Stop. Imported sessions
 * come back through the normal pull. Below: "Remove N sessions imported from …", with a confirm.
 * Shown only while the server takes imports (app-config `liftImport`).
 */
import { useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { apiFetch } from '@/api/client';
import { getMe } from '@/auth/me';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { syncAll } from '@/data/sync';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { ALL_LIFTS, LIBRARY_EXERCISES, liftName } from '../library';
import { GYM_TARGET, GymButton } from '../ui';
import { APP_NAME, importCopy as c } from './copy';
import { dumbbellSample, groupFor, nameRows, readFor, readyPayloads, rememberDumbbells, rememberedDumbbells, type DumbbellAnswer, type Ready } from './flow';
import type { ImportSource, ParsedFile } from './formats';
import type { Grouped } from './group';
import { normaliseName, rememberChoice, type NameChoice } from './match';
import { pickExportFile } from './pickFile';
import { importedCount, nokaruStarts, removeImported } from './remove';
import { sendImport, type ImportOutcome } from './send';

type Step =
  | { k: 'choose'; error?: string }
  | { k: 'unit'; source: ImportSource; file: ParsedFile }
  | { k: 'review'; source: ImportSource; grouped: Grouped }
  | { k: 'sending'; done: number; total: number }
  | { k: 'result'; source: ImportSource; grouped: Grouped; ready: Ready; outcome: ImportOutcome };

const SOURCES: readonly ImportSource[] = ['strong', 'hevy'];

/** Every lift a name can map to: the library's, then the catalogue's, once each, by name. */
const PICKABLE: readonly { id: string; name: string }[] = (() => {
  const seen = new Set<string>();
  const out: { id: string; name: string }[] = [];
  for (const e of [...LIBRARY_EXERCISES.map((x) => ({ id: x.id, name: x.name })), ...ALL_LIFTS.map((x) => ({ id: x.id, name: x.name }))]) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
})();

function errorText(e: string, source: ImportSource): string {
  const app = APP_NAME[source];
  if (e === 'not_export') return c['error.not_export'](app);
  if (e === 'other_app') return c['error.other_app'](app, APP_NAME[source === 'strong' ? 'hevy' : 'strong']);
  if (e === 'unreadable') return c['error.unreadable'];
  if (e === 'nothing') return c['error.nothing'];
  return c['error.too_large'];
}

function stopText(o: ImportOutcome): string | null {
  const s = o.stop;
  if (!s) return null;
  if (s.kind === 'invalid') return c['stop.invalid'](s.index + 1);
  if (s.kind === 'taken') return c['stop.taken'](s.index + 1);
  return c[`stop.${s.kind}`];
}

export function ImportHistoryScreen() {
  const { t } = useTheme();
  const db = useDb();
  const units = useProfile((p) => p.profile?.units) ?? 'imperial';
  const [step, setStep] = useState<Step>({ k: 'choose' });
  const [picked, setPicked] = useState<Record<string, NameChoice>>({});
  const [choosing, setChoosing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ImportSource | null>(null);
  const [busy, setBusy] = useState(false);
  const [dumbbells, setDumbbells] = useState<DumbbellAnswer | null>(null);
  const cancelled = useRef(false);
  const counts = useLive(() => Object.fromEntries(SOURCES.map((s) => [s, importedCount(db, s)])) as Record<ImportSource, number>, [db], ['workout_sessions']);

  const choose = async (source: ImportSource) => {
    if (busy) return;
    setBusy(true);
    try {
      const got = await pickExportFile();
      if (!got) return;
      if ('error' in got) return setStep({ k: 'choose', error: errorText(got.error, source) });
      const f = readFor(got.text, source);
      if ('error' in f) return setStep({ k: 'choose', error: errorText(f.error, source) });
      setPicked({});
      setDumbbells(rememberedDumbbells(source));
      // Strong's file has no unit: ask. Hevy's says it in its weight column.
      if (source === 'strong') return setStep({ k: 'unit', source, file: f });
      await toReview(source, f, 'kg');
    } finally {
      setBusy(false);
    }
  };

  const toReview = async (source: ImportSource, f: ParsedFile, unit: 'kg' | 'lb') => {
    let account: string;
    try {
      account = (await getMe()).user.documentId;
    } catch {
      return setStep({ k: 'choose', error: c['stop.offline'] });
    }
    const g = groupFor(f, unit, account);
    if ('error' in g) return setStep({ k: 'choose', error: errorText(g.error, source) });
    if (!g.sessions.length) return setStep({ k: 'choose', error: errorText('nothing', source) });
    setStep({ k: 'review', source, grouped: g });
  };

  const run = async (source: ImportSource, grouped: Grouped) => {
    const rows = nameRows(grouped, source, picked);
    const choiceOf = new Map(rows.map((r) => [r.name, r.choice]));
    // The user's own choices are remembered for the next import of this app's file
    for (const [name, choice] of Object.entries(picked)) rememberChoice(source, name, choice);
    if (dumbbells) rememberDumbbells(source, dumbbells);
    const ready = readyPayloads(grouped, (n) => choiceOf.get(n) ?? null, nokaruStarts(db), { dumbbellPairs: dumbbells === 'pair' });
    cancelled.current = false;
    setStep({ k: 'sending', done: 0, total: ready.payloads.length });
    const outcome = await sendImport(apiFetch, ready.payloads, {
      onProgress: (done, total) => setStep({ k: 'sending', done, total }),
      cancelled: () => cancelled.current,
    });
    setStep({ k: 'result', source, grouped, ready, outcome });
    AccessibilityInfo.announceForAccessibility(stopText(outcome) ?? c.done(outcome.created));
    // The imported rows reach this phone by the normal pull
    if (outcome.sent > 0) syncAll(db, apiFetch).catch(() => undefined);
  };

  const remove = (source: ImportSource) => {
    const n = removeImported(db, source);
    setRemoving(null);
    AccessibilityInfo.announceForAccessibility(c.removed(n, APP_NAME[source]));
  };

  return (
    <View testID="import-history" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={c.title} back />
      <ScrollView contentContainerStyle={styles.content}>
        {step.k === 'choose' ? (
          <View style={styles.gap}>
            <Text style={[body, { color: t.text }]}>{c.intro}</Text>
            {step.error ? (
              <Text testID="import-error" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
                {step.error}
              </Text>
            ) : null}
            {SOURCES.map((s) => (
              <View key={s} style={styles.gapSmall}>
                <GymButton testID={`import-from-${s}`} primary label={c.from(APP_NAME[s])} onPress={() => void choose(s)} disabled={busy} />
                <Text style={[caption, { color: t.muted }]}>{c.howTo(APP_NAME[s])}</Text>
              </View>
            ))}
            {SOURCES.some((s) => counts[s] > 0) ? (
              <View style={styles.gapSmall}>
                <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
                  {c.removeTitle}
                </Text>
                {SOURCES.filter((s) => counts[s] > 0).map((s) => (
                  <GymButton key={s} testID={`import-remove-${s}`} label={c.remove(counts[s], APP_NAME[s])} onPress={() => setRemoving(s)} />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {step.k === 'unit' ? (
          <View testID="import-unit" style={styles.gap}>
            <Text style={[body, { color: t.text }]}>{c.unitAsk}</Text>
            {(units === 'metric' ? (['kg', 'lb'] as const) : (['lb', 'kg'] as const)).map((u, i) => (
              <GymButton key={u} testID={`import-unit-${u}`} primary={i === 0} label={u} onPress={() => void toReview(step.source, step.file, u)} />
            ))}
          </View>
        ) : null}

        {step.k === 'review' ? <Review step={step} picked={picked} dumbbells={dumbbells} onDumbbells={setDumbbells} onSkip={(n) => setPicked((p) => ({ ...p, [n]: 'skip' }))} onChoose={setChoosing} onRun={() => void run(step.source, step.grouped)} /> : null}

        {step.k === 'sending' ? (
          <View testID="import-sending" style={styles.gap}>
            <Text accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {c.sending(step.done, step.total)}
            </Text>
            <GymButton testID="import-stop" label={c.cancel} onPress={() => (cancelled.current = true)} />
          </View>
        ) : null}

        {step.k === 'result' ? (
          <View testID="import-result" style={styles.gap}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{stopText(step.outcome) ?? c.done(step.outcome.created)}</Text>
            {[
              step.outcome.exists ? c.already(step.outcome.exists) : null,
              step.ready.overlap ? c.overlap(step.ready.overlap) : null,
              step.ready.empty ? c.empty(step.ready.empty) : null,
              step.grouped.skipped.cardio ? c.cardio(step.grouped.skipped.cardio) : null,
              step.grouped.skipped.overLimits ? c.overLimits(step.grouped.skipped.overLimits) : null,
              step.grouped.skipped.outOfRange ? c.outOfRange(step.grouped.skipped.outOfRange) : null,
            ]
              .filter((x): x is string => x !== null)
              .map((line) => (
                <Text key={line} style={[body, { color: t.muted }]}>
                  {line}
                </Text>
              ))}
            {step.outcome.stop ? <GymButton testID="import-again" primary label={c.again} onPress={() => void run(step.source, step.grouped)} /> : null}
            <GymButton testID="import-finish" primary={!step.outcome.stop} label={c.finish} onPress={() => setStep({ k: 'choose' })} />
          </View>
        ) : null}
      </ScrollView>

      {choosing !== null ? (
        <PickLiftSheet
          onClose={() => setChoosing(null)}
          onPick={(id) => {
            setPicked((p) => ({ ...p, [choosing]: id }));
            setChoosing(null);
          }}
        />
      ) : null}

      {removing !== null ? (
        <AdaptiveSheet open onClose={() => setRemoving(null)} cover="bottom" inner="pane" title={c.removeTitle} testID="import-remove-sheet">
          <View style={styles.gap}>
            <Text style={[body, { color: t.text }]}>{c.removeAsk(counts[removing], APP_NAME[removing])}</Text>
            <GymButton testID="import-remove-yes" primary label={c.removeYes} onPress={() => remove(removing)} />
            <GymButton testID="import-remove-no" label={c.removeNo} onPress={() => setRemoving(null)} />
          </View>
        </AdaptiveSheet>
      ) : null}
    </View>
  );
}

function Review({
  step,
  picked,
  dumbbells,
  onDumbbells,
  onSkip,
  onChoose,
  onRun,
}: {
  step: Extract<Step, { k: 'review' }>;
  picked: Record<string, NameChoice>;
  dumbbells: DumbbellAnswer | null;
  onDumbbells: (a: DumbbellAnswer) => void;
  onSkip: (name: string) => void;
  onChoose: (name: string) => void;
  onRun: () => void;
}) {
  const { t } = useTheme();
  const rows = useMemo(() => nameRows(step.grouped, step.source, picked), [step, picked]);
  const open = rows.filter((r) => r.choice === null).length;
  const sample = useMemo(() => {
    const m = new Map(rows.map((r) => [r.name, r.choice]));
    return dumbbellSample(step.grouped, (n) => m.get(n) ?? null);
  }, [rows, step.grouped]);
  const needsDumbbells = sample !== null && dumbbells === null;
  // A made-up figure in the file's unit, never the user's (#497)
  const each = sample?.unit === 'kg' ? 10 : 20;
  const s = step.grouped.sessions;
  const sets = s.reduce((n, x) => n + x.lifts.reduce((m, l) => m + l.sets.length, 0), 0);
  return (
    <View testID="import-review" style={styles.gap}>
      <Text testID="import-summary" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
        {c.summary(s.length, sets, s[0]!.localDate, s[s.length - 1]!.localDate)}
      </Text>
      <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
        {c.liftsTitle}
      </Text>
      <Text style={[body, { color: t.muted }]}>{c.liftsIntro}</Text>
      {rows.map((r) => {
        const key = normaliseName(r.name).replace(/\s+/g, '-');
        return (
          <View key={r.name} testID={`import-name-${key}`} style={[styles.card, { backgroundColor: t.surface }]}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{r.name}</Text>
            <Text style={[caption, { color: t.muted }]}>
              {c.sets(r.sets)} · {r.choice === null ? c.pick : r.choice === 'skip' ? c.skipped : liftName(r.choice)}
            </Text>
            <View style={styles.row}>
              <GymButton testID={`import-name-${key}-pick`} compact label={r.choice === null ? c.pick : c.change} onPress={() => onChoose(r.name)} />
              {r.choice !== 'skip' ? <GymButton testID={`import-name-${key}-skip`} compact label={c.skip} onPress={() => onSkip(r.name)} /> : null}
            </View>
          </View>
        );
      })}
      {sample ? (
        <View testID="import-dumbbells" style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {c.dumbbellTitle}
          </Text>
          <Text style={[body, { color: t.text }]}>{c.dumbbellAsk(each, sample.unit)}</Text>
          <View accessibilityRole="radiogroup" style={styles.row}>
            {(['each', 'pair'] as const).map((a) => (
              <GymButton
                key={a}
                testID={`import-dumbbells-${a}`}
                compact
                primary={dumbbells === a}
                label={`${a === 'each' ? each : each * 2} ${sample.unit}`}
                accessibilityState={{ checked: dumbbells === a }}
                onPress={() => onDumbbells(a)}
              />
            ))}
          </View>
          <Text style={[caption, { color: t.muted }]}>{c.dumbbellRow(sample.name, sample.weight, sample.unit, sample.reps)}</Text>
        </View>
      ) : null}
      {needsDumbbells ? (
        <Text testID="import-dumbbells-to-choose" accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
          {c.dumbbellToChoose}
        </Text>
      ) : null}
      {open > 0 ? (
        <Text testID="import-to-choose" accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
          {c.toChoose(open)}
        </Text>
      ) : null}
      <GymButton testID="import-run" primary label={c.importN(s.length)} onPress={onRun} disabled={open > 0 || needsDumbbells} />
    </View>
  );
}

function PickLiftSheet({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const { t } = useTheme();
  const [q, setQ] = useState('');
  const words = normaliseName(q).split(' ').filter(Boolean);
  const list = PICKABLE.filter((l) => {
    const hay = normaliseName(l.name);
    return words.every((w) => hay.includes(w));
  }).slice(0, 50);
  return (
    <AdaptiveSheet open onClose={onClose} cover="full" inner="side" title={c.pick} testID="import-pick-sheet">
      <TextInput
        testID="import-pick-search"
        value={q}
        onChangeText={setQ}
        placeholder={c.search}
        accessibilityLabel={c.search}
        placeholderTextColor={t.muted}
        style={[body, styles.search, { color: t.text, borderColor: t.inputBorder }]}
      />
      {list.length === 0 ? <Text style={[body, { color: t.muted }]}>{c.noMatch}</Text> : null}
      {list.map((l) => (
        <Pressable key={l.id} testID={`import-pick-${l.id}`} accessibilityRole="button" onPress={() => onPick(l.id)} style={styles.pickRow}>
          <Text style={[body, { color: t.text }]}>{l.name}</Text>
        </Pressable>
      ))}
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  gap: { gap: 12 },
  gapSmall: { gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { borderRadius: radii.md, padding: 12, gap: 6 },
  search: { minHeight: GYM_TARGET, borderWidth: 1, borderRadius: radii.sm, paddingHorizontal: 12, marginBottom: 8 },
  pickRow: { minHeight: GYM_TARGET, justifyContent: 'center' },
});
