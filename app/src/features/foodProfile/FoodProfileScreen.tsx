/**
 * Settings › Food you like (docs/contracts/food-profile.md §3): ten skippable questions, one per
 * step, then "Anything else?". Each Next queues that question's answer (one PATCH per finished
 * question at most, coalesced offline); the last step sends `finished: true`. A summary lists the
 * answers ("Not answered" for null, "None" for an empty list) and opens any one question on its own.
 *
 * Cover first: 48 dp rows and buttons, Skip the same size as Next, "Picked" spelled out on picked
 * rows (never colour alone). Shown only with app-config `foodProfile` and while the
 * eating-disorder setting is off (#601's `tasteProfile` kind; the row isn't shown otherwise).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { apiFetch } from '@/api/client';
import { handleForbidden } from '@/auth/state';
import { now } from '@/data/clock';
import { runGuarded } from '@/data/sync';
import { SettingsScreen, Toast } from '@/features/settings/ui';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleType } from '@/theme/type';
import { ConfirmSheet } from '@/ui/ConfirmSheet';

import {
  BATCH_LABELS,
  FOOD_PROFILE_COPY as C,
  LABELS,
  LUNCH_LABELS,
  MINUTES_LABELS,
  QUESTIONS,
  RATING_LABELS,
  SCOPE_LABELS,
  SPICE_LABELS,
  type QuestionKey,
} from './copy';
import {
  AVOID_ITEM_MAX,
  AVOID_MAX,
  AVOID_SCOPES,
  avoidKey,
  BATCH_STYLES,
  CUISINES,
  DAIRY,
  EQUIPMENT,
  LUNCH_REPEATS,
  NOTES_MAX,
  plainText,
  PROTEINS,
  RATINGS,
  SPICES,
  TEXTURES,
  WEEKNIGHT_MINUTES,
  withPicked,
  withRated,
  type Avoided,
  type FoodProfile,
  type FoodProfilePatch,
} from './schema';
import { clearFoodProfile, flushFoodProfile, queueFoodProfilePatch, refreshFoodProfile, useFoodProfile, useShownFoodProfile } from './store';

const MULTI: Partial<Record<QuestionKey, readonly string[]>> = { cuisines: CUISINES, textures: TEXTURES, equipment: EQUIPMENT };
const RATED: Partial<Record<QuestionKey, readonly string[]>> = { proteins: PROTEINS, dairy: DAIRY };
const SINGLE: Partial<Record<QuestionKey, { values: readonly (string | number)[]; labels: Record<string | number, string> }>> = {
  spice: { values: SPICES, labels: SPICE_LABELS },
  weeknightMinutes: { values: WEEKNIGHT_MINUTES, labels: MINUTES_LABELS },
  batchStyle: { values: BATCH_STYLES, labels: BATCH_LABELS },
  lunchRepeat: { values: LUNCH_REPEATS, labels: LUNCH_LABELS },
};
const QUESTION_COUNT = 10;

/** Sends the pending answers now, as a guarded sync run (no-op offline: the next sync sends them). */
async function sendNow(): Promise<void> {
  if (useNetwork.getState().online === false) return;
  try {
    await runGuarded(apiFetch, (g) => flushFoodProfile(g, () => handleForbidden()));
  } catch {
    console.warn('foodProfile: kept for the next sync');
  }
}

/** One line for the summary: the answer in words, "Not answered" or "None". */
export function summaryOf(p: FoodProfile | null, key: QuestionKey): string {
  const v = p?.[key];
  if (v === null || v === undefined) return C.notAnswered;
  if (Array.isArray(v)) {
    if (v.length === 0) return C.none;
    // Every stored answer is shown, a value this app doesn't know as stored (Security on the food
    // profile: the summary is the user's way to see what's kept until the app has an export)
    const words = (v as unknown[]).map((x) => {
      if (typeof x === 'string') return LABELS[x] ?? x;
      const e = x as { item: string; rating?: string; scope?: string };
      if (e.rating !== undefined) return `${LABELS[e.item] ?? e.item}: ${(RATING_LABELS[e.rating] ?? e.rating).toLowerCase()}`;
      return `${e.item} (${(SCOPE_LABELS[e.scope ?? ''] ?? e.scope ?? '').toLowerCase()})`;
    });
    return words.length ? words.join(', ') : C.none;
  }
  if (key === 'notes') return String(v);
  const single = SINGLE[key];
  return (single && single.labels[v as string | number]) ?? String(v);
}

export function FoodProfileScreen() {
  const { t } = useTheme();
  const shown = useShownFoodProfile();
  const pending = useFoodProfile((s) => s.record !== null);
  const rejected = useFoodProfile((s) => s.rejected);
  /** null: the summary. Otherwise the question index, and whether it was opened on its own. */
  const [at, setAt] = useState<{ i: number; one: boolean } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void runGuarded(apiFetch, (g) => refreshFoodProfile(g)).catch(() => undefined);
  }, []);

  const answer = (key: QuestionKey, value: FoodProfilePatch[keyof FoodProfilePatch] | undefined, last: boolean) => {
    const changed = value !== undefined && JSON.stringify(value) !== JSON.stringify(shown?.[key] ?? null);
    try {
      if (changed || last) queueFoodProfilePatch(changed ? ({ [key]: value } as FoodProfilePatch) : {}, { finished: last });
    } catch {
      console.warn('foodProfile: could not store an answer');
      return;
    }
    if (last || at?.one) {
      void sendNow();
      setAt(null);
      setToast(C.saved);
    } else if (at) setAt({ i: at.i + 1, one: false });
  };

  const clear = async () => {
    setBusy(true);
    const ok = await runGuarded(apiFetch, (g) => clearFoodProfile(g)).catch(() => false);
    setBusy(false);
    setAsking(false);
    setToast(ok ? C.cleared : C.clearOffline);
    if (ok) AccessibilityInfo.announceForAccessibility(C.cleared);
  };

  const overlay = (
    <>
      <ConfirmSheet
        open={asking}
        testID="food-profile-clear"
        title={C.clearTitle}
        message={C.clearMessage}
        confirm={C.clearConfirm}
        cancel={C.clearCancel}
        confirmIcon="delete"
        busy={busy}
        onConfirm={() => void clear()}
        onCancel={() => setAsking(false)}
      />
      <Toast message={toast} onHide={() => setToast(null)} />
    </>
  );

  if (at) {
    const q = QUESTIONS[at.i];
    const last = !at.one && at.i === QUESTIONS.length - 1;
    return (
      // Keyed by step: each question gets a new scroll view that starts at the top. A reused one kept
      // the last question's scroll, so a quick second tap landed on the next question's answers
      // unseen ("None of these" sat where Next had been on the cover screen)
      <SettingsScreen key={`step-${at.i}-${at.one ? 'one' : 'all'}`} title={C.screenTitle} keyboard overlay={overlay}>
        <Question
          key={q.key}
          qkey={q.key}
          title={q.title}
          hint={q.hint}
          step={at.one ? null : at.i < QUESTION_COUNT ? C.stepOf(at.i + 1, QUESTION_COUNT) : null}
          profile={shown}
          one={at.one}
          last={last}
          onAnswer={(v) => answer(q.key, v, last)}
          onSkip={() => (at.one ? setAt(null) : last ? answer(q.key, undefined, true) : setAt({ i: at.i + 1, one: false }))}
        />
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={C.screenTitle} overlay={overlay}>
      <View testID="food-profile" style={{ gap: 12 }}>
        <Text style={[body, { color: t.text }]}>{C.intro}</Text>
        <Text style={[caption, { color: t.muted }]}>{C.notSafety}</Text>
        {rejected ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {C.refused}
          </Text>
        ) : null}
        <Big testID="food-profile-start" label={shown?.answeredAt ? C.restart : C.start} primary onPress={() => setAt({ i: 0, one: false })} />
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {QUESTIONS.map((q, i) => (
            <Pressable
              key={q.key}
              testID={`food-profile-q-${q.key}`}
              accessibilityRole="button"
              accessibilityLabel={`${C.edit(q.title)} ${summaryOf(shown, q.key)}`}
              onPress={() => setAt({ i, one: true })}
              style={styles.summaryRow}
            >
              <Text style={[label, { color: t.muted }]}>{q.title}</Text>
              <Text style={[body, { color: t.text }]}>{summaryOf(shown, q.key)}</Text>
            </Pressable>
          ))}
        </View>
        {pending ? <Text style={[caption, { color: t.muted }]}>{C.rowSubPending}</Text> : null}
        {shown ? <Big testID="food-profile-clear-open" label={C.clear} onPress={() => setAsking(true)} /> : null}
      </View>
    </SettingsScreen>
  );
}

function Big({ label: text, onPress, primary, testID, disabled }: { label: string; onPress: () => void; primary?: boolean; testID?: string; disabled?: boolean }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.big, { backgroundColor: primary ? t.accent : t.surface2, opacity: disabled ? 0.5 : 1 }]}
    >
      <Text style={[label, { color: primary ? t.onAccent : t.text, fontFamily: fonts.body600 }]}>{text}</Text>
    </Pressable>
  );
}

/** A pickable row: "Picked" is spelled out, never colour alone. */
function Choice({ text, picked, onPress, multi, testID }: { text: string; picked: boolean; onPress: () => void; multi: boolean; testID: string }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole={multi ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: picked }}
      accessibilityLabel={text}
      onPress={onPress}
      style={[styles.choice, { backgroundColor: picked ? t.accentSoft : t.surface2, borderColor: picked ? t.accent : 'transparent' }]}
    >
      <Text style={[body, { color: t.text, flex: 1 }]}>{text}</Text>
      {picked ? <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{C.picked}</Text> : null}
    </Pressable>
  );
}

/**
 * How long a new question ignores taps after it appears: its choices, Skip and Next. The second tap
 * of a quick double tap lands on the new question; without this it could answer it unseen (Next
 * becomes "None of these") or pick a choice there.
 */
export const STEP_SETTLE_MS = 400;

function Question({
  qkey,
  title,
  hint,
  step,
  profile,
  one,
  last,
  onAnswer,
  onSkip,
}: {
  qkey: QuestionKey;
  title: string;
  hint?: string;
  step: string | null;
  profile: FoodProfile | null;
  one: boolean;
  last: boolean;
  onAnswer: (v: FoodProfilePatch[keyof FoodProfilePatch] | undefined) => void;
  onSkip: () => void;
}) {
  const { t } = useTheme();
  const multi = MULTI[qkey];
  const rated = RATED[qkey];
  const single = SINGLE[qkey];
  const stored = profile?.[qkey] ?? null;

  const [picks, setPicks] = useState<string[]>(() => (multi && Array.isArray(stored) ? (stored as string[]).filter((v) => multi.includes(v)) : []));
  const [ratings, setRatings] = useState<Record<string, string | undefined>>(() =>
    rated && Array.isArray(stored)
      ? Object.fromEntries((stored as { item: string; rating: string }[]).filter((r) => rated.includes(r.item) && (RATINGS as readonly string[]).includes(r.rating)).map((r) => [r.item, r.rating]))
      : {},
  );
  const [one1, setOne1] = useState<string | number | null>(() => (single && stored !== null && single.values.includes(stored as never) ? (stored as string | number) : null));
  const [avoid, setAvoid] = useState<Avoided[]>(() => (qkey === 'avoid' && Array.isArray(stored) ? (stored as Avoided[]) : []));
  const [typed, setTyped] = useState('');
  const [scope, setScope] = useState<string>('any');
  const [avoidMsg, setAvoidMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<string>(() => (qkey === 'notes' && typeof stored === 'string' ? stored : ''));

  const value = useMemo((): FoodProfilePatch[keyof FoodProfilePatch] | undefined => {
    if (multi) return withPicked(stored as string[] | null, multi, picks);
    if (rated) return withRated(stored as { item: string; rating: string }[] | null, rated, ratings);
    if (single) return one1 === null ? undefined : (one1 as never);
    if (qkey === 'avoid') return avoid;
    const n = plainText(notes);
    return n ? n.slice(0, NOTES_MAX) : null;
  }, [multi, rated, single, qkey, stored, picks, ratings, one1, avoid, notes]);

  const nothingPicked = (multi && picks.length === 0) || (rated && Object.values(ratings).every((r) => !r)) || (qkey === 'avoid' && avoid.length === 0);
  const nextLabel = one || last ? C.done : nothingPicked ? C.noneOfThese : C.next;

  // Every tap on a question (choices, ratings, Skip, Next) counts only once it has been on screen
  // for STEP_SETTLE_MS
  const shownAt = useRef(now());
  useEffect(() => {
    shownAt.current = now();
  }, []);
  const settled = (fn: () => void) => () => {
    if (now() - shownAt.current >= STEP_SETTLE_MS) fn();
  };

  const add = () => {
    const item = plainText(typed).slice(0, AVOID_ITEM_MAX);
    if (!item) return setAvoidMsg(C.avoidEmpty);
    if (avoid.length >= AVOID_MAX) return setAvoidMsg(C.avoidTooMany);
    if (avoid.some((a) => avoidKey(a.item) === avoidKey(item))) return setAvoidMsg(C.avoidDuplicate);
    setAvoid([...avoid, { item, scope }]);
    setTyped('');
    setAvoidMsg(null);
  };

  return (
    <View testID={`food-profile-question-${qkey}`} style={{ gap: 12 }}>
      {step ? <Text style={[caption, { color: t.muted }]}>{step}</Text> : null}
      <Text accessibilityRole="header" style={[titleType, { color: t.text }]}>
        {title}
      </Text>
      {hint ? <Text style={[caption, { color: t.muted }]}>{hint}</Text> : null}

      {multi
        ? multi.map((v) => (
            <Choice
              key={v}
              testID={`food-profile-pick-${v}`}
              multi
              text={LABELS[v] ?? v}
              picked={picks.includes(v)}
              onPress={settled(() => setPicks(picks.includes(v) ? picks.filter((p) => p !== v) : [...picks, v]))}
            />
          ))
        : null}

      {rated
        ? rated.map((item) => (
            <View key={item} style={[styles.card, { backgroundColor: t.surface }]} accessibilityRole="radiogroup" accessibilityLabel={LABELS[item] ?? item}>
              <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{LABELS[item] ?? item}</Text>
              {RATINGS.map((r) => (
                <Choice
                  key={r}
                  testID={`food-profile-rate-${item}-${r}`}
                  multi={false}
                  text={RATING_LABELS[r]}
                  picked={ratings[item] === r}
                  onPress={settled(() => setRatings({ ...ratings, [item]: ratings[item] === r ? undefined : r }))}
                />
              ))}
            </View>
          ))
        : null}

      {single
        ? single.values.map((v) => (
            <Choice key={String(v)} testID={`food-profile-pick-${v}`} multi={false} text={single.labels[v]} picked={one1 === v} onPress={settled(() => setOne1(one1 === v ? null : v))} />
          ))
        : null}

      {qkey === 'avoid' ? (
        <View style={{ gap: 8 }}>
          <TextInput
            testID="food-profile-avoid-input"
            accessibilityLabel={C.avoidPlaceholder}
            placeholder={C.avoidPlaceholder}
            placeholderTextColor={t.muted}
            value={typed}
            maxLength={AVOID_ITEM_MAX}
            onChangeText={setTyped}
            onSubmitEditing={add}
            style={[body, styles.input, { color: t.text, backgroundColor: t.surface2 }]}
          />
          {AVOID_SCOPES.map((s) => (
            <Choice key={s} testID={`food-profile-scope-${s}`} multi={false} text={SCOPE_LABELS[s]} picked={scope === s} onPress={settled(() => setScope(s))} />
          ))}
          <Big testID="food-profile-avoid-add" label={C.avoidAdd} onPress={settled(add)} />
          {avoidMsg ? (
            <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
              {avoidMsg}
            </Text>
          ) : null}
          {avoid.map((a) => (
            <View key={avoidKey(a.item)} style={[styles.choice, { backgroundColor: t.surface }]}>
              <Text style={[body, { color: t.text, flex: 1 }]}>{`${a.item} · ${SCOPE_LABELS[a.scope] ?? a.scope}`}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={C.avoidRemove(a.item)}
                testID={`food-profile-avoid-remove-${avoidKey(a.item)}`}
                onPress={settled(() => setAvoid(avoid.filter((x) => x !== a)))}
                style={styles.remove}
              >
                <Text style={[label, { color: t.text }]}>✕</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      {qkey === 'notes' ? (
        <View style={{ gap: 4 }}>
          <TextInput
            testID="food-profile-notes"
            accessibilityLabel={title}
            placeholder={C.notesPlaceholder}
            placeholderTextColor={t.muted}
            value={notes}
            maxLength={NOTES_MAX}
            onChangeText={(s) => setNotes(s.replace(/[\r\n]+/g, ' '))}
            style={[body, styles.input, { color: t.text, backgroundColor: t.surface2 }]}
          />
          <Text style={[caption, { color: t.muted }]}>{C.charsLeft(NOTES_MAX - notes.length)}</Text>
        </View>
      ) : null}

      <View style={styles.footer}>
        <View style={{ flex: 1 }}>
          <Big testID="food-profile-skip" label={one ? C.back : C.skip} onPress={settled(onSkip)} />
        </View>
        <View style={{ flex: 1 }}>
          <Big testID="food-profile-next" label={nextLabel} primary onPress={settled(() => onAnswer(value))} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 12, gap: 8 },
  summaryRow: { minHeight: 56, paddingVertical: 8, gap: 2, justifyContent: 'center' },
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radii.md, borderWidth: 2 },
  big: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.md },
  remove: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  footer: { flexDirection: 'row', gap: 12, marginTop: 8 },
});
