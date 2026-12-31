import { MAX_OPEN_PAUSES } from '@nokaru/shared';
import { eq, or } from 'drizzle-orm';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch } from '@/api/client';
import { handleForbidden, refreshAuth } from '@/auth/state';
import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { useDb } from '@/data/DbProvider';
import { dayOffs, mealEntries, savedMeals, weightEntries } from '@/data/schema';
import { myFoods } from '@/features/foods/schema';
import { syncAll } from '@/data/sync';
import { refreshFoodProfile } from '@/features/foodProfile/store';
import { loadRung, rungAt } from '@/features/gym/pushupLadder';
import { userRecipes } from '@/features/recipes/mine/schema';
import { Section, SettingsScreen } from '@/features/settings/ui';
import { waterEntries } from '@/features/water/schema';
import { formatAmount, unitFor } from '@/features/water/units';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleType } from '@/theme/type';
import { fetchClaudeChanges, undoClaudeChange, type ClaudeChange, type UndoResult } from './api';
import { breakableHost, relativeWhen, shortDay } from './copy';
import { monthDay } from '@/features/history/logic';
import { pastSetEntry } from './pastSet';
import { errorKind } from '@/features/meal/logSafe';
import { showBothUnits } from '@/features/preferences/prefs';
import { weightText } from '@/units/weight';

export const changesCopy = {
  title: 'Changes by Claude',
  row: 'Changes by Claude',
  rowSub: 'What connected apps logged or changed, with Undo',
  empty: 'No changes by Claude in the last 30 days.',
  note: 'Kept for 30 days.',
  log_meal: 'Logged a meal',
  update_meal: 'Edited a meal',
  delete_meal: 'Deleted a meal',
  log_weight: 'Logged a weigh-in',
  mark_day_off: 'Marked a day off',
  log_water: 'Logged water',
  // The user's own recipes (mcp-recipes.md §4)
  create_recipe: 'Added a recipe',
  update_recipe: 'Edited a recipe',
  delete_recipe: 'Deleted a recipe',
  // The push-up ladder's surface (profile.md, pushupRung)
  set_pushup_rung: 'Changed your push-up surface',
  // A past workout's sets (mcp-past-sets.md §4): the row adds the lift, set and day from the phone
  add_past_set: 'Added a set to a past workout',
  update_past_set: 'Edited a set in a past workout',
  remove_past_set: 'Removed a set from a past workout',
  past_set_other: 'Changed a past workout',
  // App copy, new for sign-off: a past workout's lift changed or added (mcp-past-sets.md §7c)
  change_past_lift: 'Changed a lift in a past workout',
  add_past_lift: 'Added a lift to a past workout',
  // App copy, new for sign-off: usuals and My foods changed by Claude (mcp-food-tools.md §5)
  save_usual: 'Saved a usual',
  update_usual: 'Edited a usual',
  delete_usual: 'Deleted a saved meal',
  log_usual: 'Logged a saved meal',
  create_food: 'Added to My foods',
  update_food: 'Edited a food in My foods',
  delete_food: 'Deleted a food from My foods',
  log_food: 'Logged a food from My foods',
  // App copy, new for sign-off: a food-question answer changed by Claude (mcp-food-profile.md §5)
  update_food_profile: 'Changed a food preferences answer',
  // App copy, new for sign-off: the weight goal changed by Claude (mcp-set-goal.md §4)
  set_goal: 'Changed your weight goal',
  // App copy, new for sign-off: a planned break Claude changed (mcp-plan-break.md §4), dates only
  plan_break_add: 'Planned a break',
  plan_break_end: 'Ended a break early',
  plan_break_cancel: 'Cancelled a break',
  breakEndsNow: 'now ends {date}',
  pastSetN: 'set {n}',
  pastSetWarmup: 'warm-up',
  // Voice-logged gym commands (mcp-live-gym.md §8a, wording with App 1): no numbers, no exercise
  gym_log_set: 'Logged a set by voice',
  gym_do_later: 'Moved a lift to later',
  gym_undo_last: 'Undid a voice-logged set',
  gym_other: 'Gym change by voice',
  live_pending: 'waiting for your phone',
  live_applied: 'added on your phone',
  live_refused: 'not added',
  other: 'Made a change',
  undo: 'Undo',
  undoA11y: 'Undo: {what}',
  undone: 'Undone',
  changedSince: 'You’ve changed this since, so it can’t be undone here.',
  already: 'Already undone.',
  // App copy, new for sign-off (mcp-food-tools.md §5's wording for the leftover)
  leftoverExpired: 'That leftover has expired, so this can’t be undone.',
  savedMealsFull: 'Your saved meals are full. Remove one, then try again.',
  foodsFull: 'My foods is full. Remove one, then try again.',
  breakOverlap: 'That would overlap another break.',
  // From the shared limit, so the words follow it (QA 2 on #1113)
  breaksFull: `You already have ${MAX_OPEN_PAUSES} breaks planned.`,
  breakTooFarBack: 'That break is now too far back to bring back.',
  gone: 'This can’t be undone any more: the entry is gone.',
  failed: 'That didn’t go through. Try again.',
  more: 'Show older',
  load: 'Can’t load the changes right now.',
  retry: 'Try again',
  offline: 'Needs a connection',
  // Why there's no Undo (the server only says undoable: false; the phone knows whether the entry is still there)
  whyChanged: 'Changed since, so it can’t be undone here.',
  whyDeleted: 'Entry deleted, so it can’t be undone here.',
  whyOther: 'Can’t be undone any more.',
  // The confirm: an undo happens once and can't itself be undone
  confirm_log_meal: 'Remove the meal Claude logged?',
  confirm_update_meal: 'Put the meal back as it was?',
  confirm_delete_meal: 'Bring back the meal Claude deleted?',
  confirm_log_weight: 'Remove the weigh-in Claude logged?',
  confirm_mark_day_off: 'Remove the day off Claude marked?',
  confirm_log_water: 'Remove the water Claude logged?',
  confirm_create_recipe: 'Remove the recipe Claude added?',
  confirm_update_recipe: 'Put the recipe back as it was?',
  confirm_delete_recipe: 'Bring back the recipe Claude deleted?',
  confirm_set_pushup_rung: 'Put your push-up surface back as it was?',
  confirm_add_past_set: 'Remove the set Claude added?',
  confirm_update_past_set: 'Put the set back as it was?',
  confirm_remove_past_set: 'Bring back the set Claude removed?',
  confirm_change_past_lift: 'Put the lift back as it was?',
  confirm_add_past_lift: 'Remove the lift Claude added?',
  // App copy, new for sign-off (mcp-food-tools.md §5)
  confirm_save_usual: 'Remove the usual Claude saved?',
  confirm_update_usual: 'Put the usual back as it was?',
  confirm_delete_usual: 'Bring back the saved meal Claude deleted?',
  confirm_log_usual: 'Remove the meal Claude logged?',
  confirm_create_food: 'Remove the food Claude added?',
  confirm_update_food: 'Put the food back as it was?',
  confirm_delete_food: 'Bring back the food Claude deleted?',
  confirm_log_food: 'Remove the meal Claude logged?',
  confirm_update_food_profile: 'Put your answer back as it was?',
  confirm_set_goal: 'Put your weight goal back as it was?',
  confirm_plan_break_add: 'Remove the break Claude planned?',
  confirm_plan_break_end: 'Put the break’s last day back?',
  confirm_plan_break_cancel: 'Bring back the break Claude cancelled?',
  confirm_other: 'Undo this change?',
  confirmNote: 'This can’t be redone.',
  cancel: 'Cancel',
} as const;

/** The note under a row after its Undo. */
const UNDO_NOTE: Record<UndoResult, string> = {
  undone: changesCopy.undone,
  changed_since: changesCopy.changedSince,
  already: changesCopy.already,
  gone: changesCopy.gone,
  leftover_expired: changesCopy.leftoverExpired,
  saved_meals_full: changesCopy.savedMealsFull,
  foods_full: changesCopy.foodsFull,
  break_overlap: changesCopy.breakOverlap,
  breaks_full: changesCopy.breaksFull,
  break_too_far_back: changesCopy.breakTooFarBack,
};
const TOOL: Record<string, keyof typeof changesCopy> = {
  log_meal: 'log_meal',
  update_meal: 'update_meal',
  delete_meal: 'delete_meal',
  log_weight: 'log_weight',
  mark_day_off: 'mark_day_off',
  log_water: 'log_water',
  create_recipe: 'create_recipe',
  update_recipe: 'update_recipe',
  delete_recipe: 'delete_recipe',
  set_pushup_rung: 'set_pushup_rung',
  add_past_set: 'add_past_set',
  update_past_set: 'update_past_set',
  remove_past_set: 'remove_past_set',
  change_past_lift: 'change_past_lift',
  add_past_lift: 'add_past_lift',
  save_usual: 'save_usual',
  update_usual: 'update_usual',
  delete_usual: 'delete_usual',
  log_usual: 'log_usual',
  create_food: 'create_food',
  update_food: 'update_food',
  delete_food: 'delete_food',
  log_food: 'log_food',
  update_food_profile: 'update_food_profile',
  set_goal: 'set_goal',
  plan_break_add: 'plan_break_add',
  plan_break_end: 'plan_break_end',
  plan_break_cancel: 'plan_break_cancel',
};

/** The copy key a change reads by: a break's by its action (mcp-plan-break.md §4), others by the tool. */
const toolKeyOf = (c: Pick<ClaudeChange, 'tool' | 'type' | 'pause'>): string => (c.type === 'pause' && c.pause ? `plan_break_${c.pause.action}` : c.tool);

/**
 * The question a food-preferences change was for, by its key (mcp-food-profile.md §4: the key only,
 * never the answer): the form's own short names. A key the app doesn't know names nothing.
 */
export const FOOD_QUESTION_NAME: Record<string, string> = {
  cuisines: 'Cuisines',
  proteins: 'Proteins',
  dairy: 'Dairy',
  avoid: 'Foods you avoid',
  textures: 'Textures',
  spice: 'Spice',
  weeknightMinutes: 'Weeknight cooking time',
  equipment: 'What you cook with',
  batchStyle: 'How you like to cook',
  lunchRepeat: 'Same lunch most days',
  notes: 'Your note',
};

/** The entry's own words, from the phone (the list never carries entry text or numbers): a meal's description, a weight, an amount of water, a date. */
export function localDetail(db: Db, c: Pick<ClaudeChange, 'type' | 'clientId' | 'documentId' | 'pushupRung' | 'pastSet' | 'pastLift' | 'foodProfile' | 'pause'>, units: 'imperial' | 'metric'): string | null {
  return localEntry(db, c, units).detail;
}

/** The local row for a change: its words, and whether it's there, deleted, or not on this phone. */
export function localEntry(
  db: Db,
  c: Pick<ClaudeChange, 'type' | 'clientId' | 'documentId' | 'pushupRung' | 'pastSet' | 'pastLift' | 'foodProfile' | 'pause'>,
  units: 'imperial' | 'metric',
): { detail: string | null; state: 'live' | 'deleted' | 'unknown' } {
  // One food profile per account, kept on the server: the row names the question, never the answer
  // The goal lives on the profile: the row names nothing more than "Changed your weight goal"
  if (c.type === 'goal') return { detail: null, state: 'live' };
  // A break: its dates as the change left them (an end gives its new last day)
  if (c.type === 'pause') {
    const p = c.pause;
    if (!p) return { detail: null, state: 'unknown' };
    return { detail: p.action === 'end' ? changesCopy.breakEndsNow.replace('{date}', monthDay(p.toDate)) : `${monthDay(p.fromDate)} – ${monthDay(p.toDate)}`, state: 'live' };
  }
  if (c.type === 'food_profile') {
    const key = c.foodProfile?.question;
    // Own keys only: a key like "toString" never reads an inherited property (QA 2)
    return { detail: key && Object.hasOwn(FOOD_QUESTION_NAME, key) ? FOOD_QUESTION_NAME[key] : null, state: 'live' };
  }
  // A past workout's set (mcp-past-sets.md §4): found by the session's documentId only
  if (c.type === 'workout_set') return pastSetEntry(db, c);
  const state = (row: { deletedAt: string | null } | undefined) => (!row ? 'unknown' : row.deletedAt ? 'deleted' : 'live');
  const ids = <T extends { clientId: unknown; documentId: unknown }>(t: T) => {
    const conds = [];
    if (c.clientId) conds.push(eq(t.clientId as never, c.clientId));
    if (c.documentId) conds.push(eq(t.documentId as never, c.documentId));
    return conds.length ? or(...conds) : undefined;
  };
  if (c.type === 'meal') {
    const w = ids(mealEntries);
    const row = w ? db.select({ d: mealEntries.description, deletedAt: mealEntries.deletedAt }).from(mealEntries).where(w).get() : undefined;
    return { detail: row?.d ?? null, state: state(row) };
  }
  if (c.type === 'weight') {
    const w = ids(weightEntries);
    const row = w ? db.select({ kg: weightEntries.weightKg, deletedAt: weightEntries.deletedAt }).from(weightEntries).where(w).get() : undefined;
    return { detail: row?.kg != null ? weightText(row.kg, { units, showBoth: showBothUnits() }) : null, state: state(row) };
  }
  if (c.type === 'water') {
    const w = ids(waterEntries);
    const row = w ? db.select({ ml: waterEntries.amountMl, deletedAt: waterEntries.deletedAt }).from(waterEntries).where(w).get() : undefined;
    return { detail: row?.ml != null ? formatAmount(row.ml, unitFor(units), showBothUnits()) : null, state: state(row) };
  }
  if (c.type === 'recipe') {
    const w = ids(userRecipes);
    const row = w ? db.select({ title: userRecipes.title, deletedAt: userRecipes.deletedAt }).from(userRecipes).where(w).get() : undefined;
    return { detail: row?.title ?? null, state: state(row) };
  }
  // A usual or leftover, and a My food (mcp-food-tools.md §5): named from the phone's own row
  if (c.type === 'saved_meal') {
    const w = ids(savedMeals);
    const row = w ? db.select({ name: savedMeals.name, deletedAt: savedMeals.deletedAt }).from(savedMeals).where(w).get() : undefined;
    return { detail: row?.name ?? null, state: state(row) };
  }
  if (c.type === 'my_food') {
    const w = ids(myFoods);
    const row = w ? db.select({ name: myFoods.name, deletedAt: myFoods.deletedAt }).from(myFoods).where(w).get() : undefined;
    return { detail: row?.name ?? null, state: state(row) };
  }
  // One rung per account, kept on the phone: the row names the surface as it is now
  // The surface Claude set (the server's `to`), even after the phone changed it since (QA 1 on #712);
  // an older server without it: the surface as it is now
  if (c.type === 'pushup_rung') return { detail: rungAt(c.pushupRung?.to ?? loadRung()).name, state: 'live' };
  const w = ids(dayOffs);
  const row = w ? db.select({ d: dayOffs.localDate, deletedAt: dayOffs.deletedAt }).from(dayOffs).where(w).get() : undefined;
  return { detail: row?.d ? shortDay(`${row.d}T12:00:00.000Z`) : null, state: state(row) };
}

const GYM_TOOL: Record<string, keyof typeof changesCopy> = { log_set: 'gym_log_set', do_later: 'gym_do_later', undo_last: 'gym_undo_last' };

/** A gym item's line: "Logged a set by voice · added on your phone"; no suffix once its status is unknown. */
export function gymWhat(c: Pick<ClaudeChange, 'tool' | 'live'>): string {
  const what = changesCopy[GYM_TOOL[c.tool] ?? 'gym_other'];
  const status = c.live?.status;
  return status ? `${what} · ${changesCopy[`live_${status}`]}` : what;
}

/** Why a change that isn't undone has no Undo. */
export function whyNoUndo(tool: string, state: 'live' | 'deleted' | 'unknown'): string {
  // A deleted meal's or recipe's undo brings it back, so a deleted row explains nothing for those deletes
  if (state === 'deleted' && tool !== 'delete_meal' && tool !== 'delete_recipe') return changesCopy.whyDeleted;
  if (state === 'live' || state === 'deleted') return changesCopy.whyChanged;
  return changesCopy.whyOther;
}

/**
 * Settings › Claude access › Changes by Claude (spec §6, requirements 20 and 22): the last 30
 * days, newest first, 50 a page. Each row says what was done, when and by which app (plain text,
 * never a link), with Undo while the server says it's undoable.
 */
export function ChangesScreen() {
  const { t } = useTheme();
  const db = useDb();
  const units = useProfile((s) => s.profile?.units) ?? 'imperial';
  const offline = useNetwork((s) => s.online === false);
  const [changes, setChanges] = useState<ClaudeChange[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState<{ change: ClaudeChange; detail: string | null } | null>(null);

  // State is set only after the request (never synchronously inside the effect)
  const load = useCallback(async (before?: string) => {
    try {
      const page = await fetchClaudeChanges(before);
      setFailed(false);
      setChanges((cur) => (before && cur ? [...cur, ...page.changes] : page.changes));
      setNextBefore(page.nextBefore);
    } catch {
      setFailed(true);
    }
  }, []);
  // The first page, as ClaudeAccessScreen reads its list: state only in the promise's callbacks
  useEffect(() => {
    let alive = true;
    fetchClaudeChanges()
      .then((page) => {
        if (!alive) return;
        setChanges(page.changes);
        setNextBefore(page.nextBefore);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const undo = async (c: ClaudeChange) => {
    setBusy(c.id);
    try {
      const r = await undoClaudeChange(c.id);
      setNotes((n) => ({ ...n, [c.id]: UNDO_NOTE[r] }));
      // A full cap can clear (remove a usual or a food, then try again): keep its Undo
      const full = r === 'saved_meals_full' || r === 'foods_full';
      if (!full) setChanges((cur) => cur?.map((x) => (x.id === c.id ? { ...x, undoable: false, undoneAt: r === 'undone' ? new Date(now()).toISOString() : x.undoneAt } : x)) ?? cur);
      // The undo changed the entry on the server: pull it, then read the rows again, so a row names
      // the entry as it is now (an edited recipe's old title back), not as the phone last had it
      // (QA 2 on #662)
      // The rung lives on the profile, not in a synced table: read /api/me again, which puts the
      // server's rung back on the phone (rungSync.applyServerRung), then name it in the row
      if (r === 'undone' && (c.type === 'pushup_rung' || c.type === 'goal')) {
        // Both live on the profile: read it again (the goal: mcp-set-goal.md §4)
        refreshAuth()
          .then(() => setChanges((cur) => (cur ? [...cur] : cur)))
          .catch((e: unknown) => console.warn('changes: refresh after undo failed', errorKind(e)));
      } else if (r === 'undone' && c.type === 'food_profile') {
        // The food profile isn't a synced type: read the server's copy again (mcp-food-profile.md §4)
        refreshFoodProfile(apiFetch).catch((e: unknown) => console.warn('changes: food profile refresh after undo failed', errorKind(e)));
      } else if (r === 'undone') {
        syncAll(db, apiFetch, { onForbidden: () => handleForbidden() })
          .then(() => setChanges((cur) => (cur ? [...cur] : cur)))
          .catch((e: unknown) => console.warn('changes: sync after undo failed', errorKind(e)));
      }
    } catch {
      setNotes((n) => ({ ...n, [c.id]: changesCopy.failed }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsScreen title={changesCopy.title}>
      {failed ? (
        <View style={{ gap: 8 }}>
          <Text style={[body, { color: t.text, paddingHorizontal: 6 }]}>{changesCopy.load}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.button}>
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{changesCopy.retry}</Text>
          </Pressable>
        </View>
      ) : changes === null ? (
        <Text style={[label, { color: t.muted, paddingHorizontal: 6 }]}>Loading…</Text>
      ) : changes.length === 0 ? (
        <Text testID="claude-changes-empty" style={[body, { color: t.muted, paddingHorizontal: 6 }]}>
          {changesCopy.empty}
        </Text>
      ) : (
        <Section>
          {changes.map((c, i) => {
            // A gym item has no entry on the phone to look up and no Undo here (untick it on the gym
            // day): its words and its status only, never a number or an exercise (§8a)
            const gym = c.type === 'gym';
            const what = gym ? gymWhat(c) : changesCopy[TOOL[toolKeyOf(c)] ?? (c.type === 'workout_set' ? 'past_set_other' : 'other')];
            const { detail, state } = gym ? { detail: null, state: 'unknown' as const } : localEntry(db, c, units);
            const when = relativeWhen(c.at, now());
            const meta = [when, c.byClient].filter(Boolean).join(' · ');
            const metaShown = [when, c.byClient ? breakableHost(c.byClient) : null].filter(Boolean).join(' · ');
            const note = gym ? null : (notes[c.id] ?? (c.undoneAt ? changesCopy.undone : !c.undoable ? whyNoUndo(c.tool, state) : null));
            return (
              <View key={c.id} testID={`claude-change-${c.id}`} style={[styles.row, i < changes.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }]}>
                <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={[what, detail, meta, note].filter(Boolean).join('. ')}>
                  <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{detail ? `${what} · ${detail}` : what}</Text>
                  {/* The app's host as plain text, never a link (security C) */}
                  <Text style={[caption, { color: t.muted }]}>{metaShown}</Text>
                  {note ? (
                    <Text testID={`claude-change-note-${c.id}`} accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
                      {note}
                    </Text>
                  ) : null}
                </View>
                {c.undoable ? (
                  <Pressable
                    testID={`claude-change-undo-${c.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={changesCopy.undoA11y.replace('{what}', detail ? `${what}, ${detail}` : what)}
                    accessibilityState={{ disabled: offline || busy !== null }}
                    disabled={offline || busy !== null}
                    onPress={() => setAsking({ change: c, detail })}
                    style={styles.button}
                  >
                    <Text style={[label, { color: offline ? t.muted : t.text, fontFamily: fonts.body600 }]}>{changesCopy.undo}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </Section>
      )}
      {offline && changes?.some((c) => c.undoable) ? <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{changesCopy.offline}</Text> : null}
      {nextBefore ? (
        <Pressable testID="claude-changes-more" accessibilityRole="button" onPress={() => void load(nextBefore)} style={styles.button}>
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{changesCopy.more}</Text>
        </Pressable>
      ) : null}
      {changes && changes.length ? <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{changesCopy.note}</Text> : null}

      <Modal visible={asking !== null} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setAsking(null)}>
        <Pressable accessibilityLabel={changesCopy.cancel} style={[StyleSheet.absoluteFill, styles.scrim]} onPress={() => setAsking(null)} />
        <View style={styles.center} pointerEvents="box-none">
          {asking ? (
            <View testID="claude-undo-confirm" style={[styles.dialog, { backgroundColor: t.surfaceHi }]}>
              <Text accessibilityRole="header" style={[titleType, { color: t.text }]}>
                {changesCopy[`confirm_${toolKeyOf(asking.change)}` as keyof typeof changesCopy] ?? changesCopy.confirm_other}
              </Text>
              {asking.detail ? (
                <Text testID="claude-undo-confirm-detail" style={[body, { color: t.text }]}>
                  {asking.detail}
                </Text>
              ) : null}
              <Text style={[caption, { color: t.muted }]}>{changesCopy.confirmNote}</Text>
              <View style={styles.buttons}>
                <Pressable accessibilityRole="button" onPress={() => setAsking(null)} style={[styles.dialogButton, { backgroundColor: t.surface2 }]}>
                  <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{changesCopy.cancel}</Text>
                </Pressable>
                <Pressable
                  testID="claude-undo-confirm-ok"
                  accessibilityRole="button"
                  onPress={() => {
                    const c = asking.change;
                    setAsking(null);
                    void undo(c);
                  }}
                  style={[styles.dialogButton, { backgroundColor: t.accent }]}
                >
                  <Text style={[body, { color: t.onAccent, fontFamily: fonts.body600 }]}>{changesCopy.undo}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 64 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.6)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, borderRadius: radii.lg, padding: 16, gap: 12 },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  dialogButton: { flexGrow: 1, minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  button: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
});
