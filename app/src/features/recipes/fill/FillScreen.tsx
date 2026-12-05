import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { defaultSlot } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { usualsList } from '@/data/queries';
import type { Slot } from '@/data/schema';
import { foodsList } from '@/features/foods/logic';
import { deleteMeal, groupThousands, logExactMeal, SLOT_LABEL, SLOTS } from '@/features/today/logic';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { useMyRecipes } from '../mine/use';
import { useHiddenIds } from '../prefs';
import { LogBar, SheetConfirm } from '../LogBar';
import { useLeftToday } from '../RecipesScreen';
import { useRecipes } from '../store';
import { FILL_COPY } from './copy';
import { foodCandidate, hasNumbers, recipeCandidate, usualCandidate, type Candidate, type PickKind } from './picks';
import { MAX_PICKS, MAX_SERVINGS, SERVING_STEP, sizePicks, totalsOf } from './sizing';
import { errorKind } from '@/features/meal/logSafe';

type Filter = 'all' | PickKind;
const FILTERS: readonly { key: Filter; label: string }[] = [
  { key: 'all', label: FILL_COPY.all },
  { key: 'food', label: FILL_COPY.foods },
  { key: 'usual', label: FILL_COPY.usuals },
  { key: 'recipe', label: FILL_COPY.recipes },
];

/** Everything that can be picked: exact numbers only. */
function useCandidates(): Candidate[] {
  const db = useDb();
  const foods = useLive(() => foodsList(db), [db], ['my_foods']);
  const usuals = useLive(() => usualsList(db), [db], ['saved_meals']);
  const library = useRecipes((s) => s.recipes);
  const hidden = useHiddenIds();
  const mine = useMyRecipes();
  return useMemo(() => {
    const recipes = [...mine.filter((r) => r.mine.numbers), ...library.filter((r) => !hidden.includes(r.documentId))];
    return [...foods.map(foodCandidate), ...usuals.map(usualCandidate), ...recipes.map(recipeCandidate)].filter(hasNumbers);
  }, [foods, usuals, library, hidden, mine]);
}

const servingsText = (n: number) => String(Math.round(n * 100) / 100);

/** Route `/fill`: pick foods, and Nokaru sizes them to fill what's left today (protein first). */
export function FillScreen() {
  const { t } = useTheme();
  const left = useLeftToday();
  const candidates = useCandidates();
  const [picked, setPicked] = useState<string[]>([]);
  // The picks and what was left when they were sized: frozen, so logging them doesn't re-size
  // against the new "left" (QA 2 on #421)
  const [sized, setSized] = useState<{ picks: Candidate[]; left: { calories: number; proteinG: number } } | null>(null);

  return (
    <View testID="fill" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={FILL_COPY.title} back />
      {sized ? (
        <Result picks={sized.picks} left={sized.left} onChange={() => setSized(null)} />
      ) : (
        <PickList
          candidates={candidates}
          picked={picked}
          onToggle={(key) => setPicked((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.length >= MAX_PICKS ? cur : [...cur, key]))}
          onSize={() => {
            if (!left) return;
            const picks = picked.map((k) => candidates.find((c) => c.key === k)).filter((c): c is Candidate => c != null);
            setSized({ picks, left: { ...left } });
          }}
          disabled={!left}
        />
      )}
    </View>
  );
}

function PickList({
  candidates,
  picked,
  onToggle,
  onSize,
  disabled,
}: {
  candidates: Candidate[];
  picked: string[];
  onToggle: (key: string) => void;
  onSize: () => void;
  disabled: boolean;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const inFilter = candidates.filter((c) => filter === 'all' || c.kind === filter);
  const shown = inFilter.filter((c) => !q || c.name.toLowerCase().includes(q));
  const full = picked.length >= MAX_PICKS;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text style={[caption, { color: t.muted }]}>{FILL_COPY.pickHint}</Text>
        <View accessibilityRole="radiogroup" style={styles.chips}>
          {FILTERS.map((f) => {
            const on = filter === f.key;
            return (
              <Pressable
                key={f.key}
                accessibilityRole="radio"
                accessibilityLabel={f.label}
                accessibilityState={{ checked: on }}
                onPress={() => setFilter(f.key)}
                style={[styles.chip, { backgroundColor: on ? t.accent : t.surface2 }]}
              >
                <Text maxFontSizeMultiplier={1.6} style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          accessibilityLabel={FILL_COPY.search}
          placeholder={FILL_COPY.search}
          placeholderTextColor={t.muted}
          value={query}
          onChangeText={setQuery}
          style={[styles.search, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
        />
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {shown.length === 0 ? <Text style={[body, { color: t.muted }]}>{q && inFilter.length > 0 ? FILL_COPY.noMatch : FILL_COPY.none}</Text> : null}
          {shown.map((c) => {
            const on = picked.includes(c.key);
            const off = !on && full;
            const numbers = `${groupThousands(c.kcal)} kcal · ${c.proteinG} g protein · ${c.unit}`;
            return (
              <Pressable
                key={c.key}
                accessibilityRole="checkbox"
                accessibilityLabel={`${c.name}, ${numbers}`}
                accessibilityState={{ checked: on, disabled: off }}
                disabled={off}
                onPress={() => onToggle(c.key)}
                style={styles.pickRow}
              >
                <Icon name={on ? 'check_box' : 'check_box_outline_blank'} filled={on} color={off ? t.muted : on ? t.accent : t.text} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={2} style={[body, { color: off ? t.muted : t.text, fontFamily: fonts.body600 }]}>
                    {c.name}
                  </Text>
                  <Text style={[caption, { color: t.muted }]}>{numbers}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
      <View style={[styles.footer, { borderTopColor: t.border, paddingBottom: 12 + insets.bottom }]}>
        {full ? <Text style={[caption, { color: t.muted }]}>{FILL_COPY.upTo}</Text> : null}
        <Button title={FILL_COPY.size(Math.max(picked.length, 1))} disabled={picked.length === 0 || disabled} onPress={onSize} />
      </View>
    </View>
  );
}

function Result({ picks, left, onChange }: { picks: Candidate[]; left: { calories: number; proteinG: number }; onChange: () => void }) {
  const { t } = useTheme();
  const db = useDb();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  // Sized once, when the result opens; the steppers then change one pick at a time
  const [initial] = useState(() => sizePicks(picks, left));
  const [servings, setServings] = useState<Record<string, number>>(() => Object.fromEntries(initial.map((s) => [s.key, s.servings])));
  const noRoom = new Set(initial.filter((s) => s.noRoom).map((s) => s.key));
  const [slot, setSlot] = useState<Slot>(() => defaultSlot(new Date(now()), tz));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast, show: showToast, undo } = useUndoToast();
  const router = useRouter();
  // One log per sizing: after Log all, the button is done until Undo (QA 2 on #421: a second tap
  // logged the same meal twice)
  const [logged, setLogged] = useState<string | null>(null);
  // Two deliberate taps (QA 2's UX audit): the bar opens the sheet, and Log all in it logs
  const [logOpen, setLogOpen] = useState(false);
  const openRef = useRef<ComponentRef<typeof View>>(null);

  const total = totalsOf(picks, servings);
  const room = Math.max(0, left.calories);
  const over = total.kcal - room;
  const anyProtein = picks.some((p) => p.proteinG > 0);
  const toLog = picks.filter((p) => (servings[p.key] ?? 0) > 0);

  const step = (key: string, d: number) =>
    setServings((s) => {
      const pick = picks.find((p) => p.key === key);
      const cur = s[key] ?? 0;
      // A 0 kcal pick is one serving; anything else ½ to the max, or 0
      const next = pick?.kcal === 0 ? cur : Math.min(MAX_SERVINGS, Math.max(0, cur + d));
      return { ...s, [key]: next };
    });

  const logAll = async () => {
    if (logged) return;
    setBusy(true);
    setError(null);
    try {
      const items = toLog.map((p) => p.itemAt(servings[p.key]));
      const id = await logExactMeal(
        db,
        {
          description: toLog.map((p) => p.name).join(', ').slice(0, 500),
          items,
          calories: items.reduce((a, it) => a + it.calories, 0),
          proteinG: Math.round(items.reduce((a, it) => a + it.proteinG, 0) * 10) / 10,
          source: 'manual',
        },
        { slot, tz, at: now() },
      );
      setLogged(id);
      setLogOpen(false);
      showToast(`${FILL_COPY.logged} · ${SLOT_LABEL[slot]}`, () => {
        setLogged(null);
        deleteMeal(db, id).catch((e: unknown) => console.warn('fill: undo failed', errorKind(e)));
      });
      AccessibilityInfo.announceForAccessibility(`${FILL_COPY.logged} to ${SLOT_LABEL[slot]}`);
    } catch (e) {
      console.warn('fill: could not log', errorKind(e));
      setError(FILL_COPY.couldntLog);
    }
    setBusy(false);
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content}>
        <View testID="fill-summary" accessibilityLiveRegion="polite" style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {FILL_COPY.fills(groupThousands(total.kcal), groupThousands(room), String(total.proteinG), Math.max(0, Math.round(left.proteinG)))}
          </Text>
          {over > 0 ? <Text style={[caption, { color: t.text }]}>{FILL_COPY.over(groupThousands(over))}</Text> : null}
          {left.proteinG <= 0 ? <Text style={[caption, { color: t.muted }]}>{FILL_COPY.proteinDone}</Text> : null}
          {left.proteinG > 0 && !anyProtein ? <Text style={[caption, { color: t.muted }]}>{FILL_COPY.noProteinPicks}</Text> : null}
        </View>
        {picks.map((p) => {
          const s = servings[p.key] ?? 0;
          const at = totalsOf([p], { [p.key]: s });
          const zero = s === 0;
          return (
            <View key={p.key} testID={`fill-pick-${p.key}`} style={[styles.card, { backgroundColor: t.surface }]}>
              <Text numberOfLines={2} style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
                {p.name}
              </Text>
              <Text style={[caption, { color: t.muted }]}>
                {zero && noRoom.has(p.key) ? FILL_COPY.noRoom : `${servingsText(s)} × ${p.unit} · ${groupThousands(at.kcal)} kcal · ${at.proteinG} g protein`}
              </Text>
              {p.proteinG <= 0 ? <Text style={[caption, { color: t.muted }]}>{FILL_COPY.noProtein}</Text> : null}
              {p.kcal > 0 ? (
                <View style={styles.stepRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={FILL_COPY.fewer(p.name)}
                    disabled={s <= 0}
                    onPress={() => step(p.key, -SERVING_STEP)}
                    style={styles.stepper}
                  >
                    <Icon name="remove" color={s <= 0 ? t.muted : t.accent} />
                  </Pressable>
                  <Text testID={`fill-servings-${p.key}`} style={[styles.count, { color: t.text }]}>
                    {servingsText(s)}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={FILL_COPY.more(p.name)}
                    disabled={s >= MAX_SERVINGS}
                    onPress={() => step(p.key, SERVING_STEP)}
                    style={styles.stepper}
                  >
                    <Icon name="add" color={s >= MAX_SERVINGS ? t.muted : t.accent} />
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
        <Button variant="plain" title={FILL_COPY.change} onPress={onChange} />
      </ScrollView>
      <LogBar
        testID="fill-log-bar"
        action={
          logged ? (
            <Button variant="secondary" title={FILL_COPY.done} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          ) : (
            <View ref={openRef} collapsable={false}>
              <Button
                title={FILL_COPY.logAllOpen}
                accessibilityLabel={FILL_COPY.logAllOpenLabel}
                disabled={toLog.length === 0}
                onPress={() => {
                  setError(null);
                  setLogOpen(true);
                }}
              />
            </View>
          )
        }
        summary={logged ? `${FILL_COPY.logged} · ${SLOT_LABEL[slot]}` : FILL_COPY.barFills(groupThousands(total.kcal), groupThousands(room))}
        notice={
          !logOpen && error ? (
            <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
              {error}
            </Text>
          ) : null
        }
      />
      <UndoToast toast={toast} onUndo={undo} />
      <AdaptiveSheet
        open={logOpen && !logged}
        onClose={() => setLogOpen(false)}
        cover="bottom"
        inner="side"
        title={FILL_COPY.sheetTitle}
        testID="fill-log-sheet"
        returnFocusRef={openRef}
      >
        <View style={{ gap: 8 }}>
          <View accessibilityRole="radiogroup" accessibilityLabel={FILL_COPY.meal} style={styles.slots}>
            {SLOTS.map((sl) => {
              const on = sl === slot;
              return (
                <Pressable
                  key={sl}
                  accessibilityRole="radio"
                  accessibilityLabel={SLOT_LABEL[sl]}
                  accessibilityState={{ checked: on }}
                  onPress={() => setSlot(sl)}
                  style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
                >
                  <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3} style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>
                    {SLOT_LABEL[sl]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {FILL_COPY.fills(groupThousands(total.kcal), groupThousands(room), String(total.proteinG), Math.max(0, Math.round(left.proteinG)))}
          </Text>
          {error ? (
            <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
              {error}
            </Text>
          ) : null}
          <SheetConfirm>
            <Button title={FILL_COPY.logAll} busy={busy} disabled={busy || toLog.length === 0} onPress={() => void logAll()} />
          </SheetConfirm>
        </View>
      </AdaptiveSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full, justifyContent: 'center' },
  search: { ...body, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: 12 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' },
  stepper: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  count: { width: 48, textAlign: 'center', fontFamily: fonts.numeral700, fontSize: 18, fontVariant: ['tabular-nums'] },
  slots: { flexDirection: 'row', gap: 4 },
  slot: { flex: 1, minHeight: 48, borderRadius: radii.full, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 16, paddingTop: 8, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
});
