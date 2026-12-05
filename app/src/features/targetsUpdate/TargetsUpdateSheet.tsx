/**
 * "Update my targets?" (targets-v2.md §3): the sheet (at screen level: Today and Settings render it
 * last), Today's banner, and the hook that says whether either applies. The model is model.ts.
 */
import { localDateOf } from '@nokaru/shared';
import { useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { SwitchRow } from '@/features/gyms/ui';
import { groupThousands } from '@/setup/targets';
import { useProfile } from '@/state/profile';
import { useProfilePatch } from '@/state/profilePatch';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { acceptTargetsUpdate, noteNotNow, targetsUpdateFor, type TargetsUpdate } from './model';

/** Health copy (#491): estimates, the user's choice, no pressure. */
export const targetsUpdateCopy = {
  title: 'Update my targets?',
  banner: 'New target estimates are ready · Review',
  settingsRow: 'Update targets',
  settingsSub: 'New estimates: {calories} kcal, {protein} g protein',
  body: 'The app now starts from a more typical day. Either way, these are estimates the app tunes after 4 weeks.',
  calories: 'Calories',
  protein: 'Protein',
  change: '{from} → {to} {unit}',
  spoken: '{label}: now {from}, new estimate {to} {unit}',
  dropCalories: 'Use the new estimate instead of my {n} kcal',
  dropProtein: 'Use the new estimate instead of my {n} g',
  keepsOwn: 'Your own target stays unless you switch it here.',
  update: 'Update',
  notNow: 'Not now',
  saved: 'Updated. Your targets use the new estimates.',
  pending: 'Updated on this phone. It syncs when you’re back online.',
  failed: 'Couldn’t save that. Nothing changed; try again.',
} as const;

const fmt = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

/** The comparison when the update can be offered now (server flag, version 1, nothing pending). */
export function useTargetsUpdate(): TargetsUpdate | null {
  const flag = useAppConfig((s) => s.targetsVersion);
  const profile = useProfile((s) => s.profile);
  const pending = useProfilePatch((s) => s.record?.patch?.targetsVersion != null);
  if (!flag || pending || !profile) return null;
  let asOf: string;
  try {
    asOf = localDateOf(new Date(now()), profile.timezone);
  } catch {
    asOf = new Date(now()).toISOString().slice(0, 10);
  }
  return targetsUpdateFor(profile, asOf);
}

function ChangeRow({ label, from, to, unit, own }: { label: string; from: number; to: number; unit: string; own: boolean }) {
  const { t } = useTheme();
  const f = unit === 'kcal' ? groupThousands(from) : String(from);
  const n = unit === 'kcal' ? groupThousands(to) : String(to);
  return (
    <View accessible accessibilityLabel={fmt(targetsUpdateCopy.spoken, { label, from: f, to: n, unit })} style={[styles.change, { backgroundColor: t.surface2 }]}>
      <Text style={[body, { color: t.text, flex: 1 }]}>{label}</Text>
      <Text style={[body, { color: own ? t.muted : t.text, fontFamily: fonts.body600 }]}>{fmt(targetsUpdateCopy.change, { from: f, to: n, unit })}</Text>
    </View>
  );
}

export function TargetsUpdateSheet({
  db,
  update,
  onClose,
  onDone,
  returnFocusRef,
}: {
  db: Db | null;
  update: TargetsUpdate;
  /** Closed without a choice, or after "Not now": counted as "Not now". */
  onClose: () => void;
  /** After "Update", with the note to show. */
  onDone: (note: string) => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}) {
  const { t } = useTheme();
  const [dropCalories, setDropCalories] = useState(false);
  const [dropProtein, setDropProtein] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const notNow = () => {
    if (busy) return;
    noteNotNow(now());
    onClose();
  };
  const accept = async () => {
    setBusy(true);
    setFailed(false);
    const r = await acceptTargetsUpdate(db, { dropCalorieOverride: dropCalories, dropProteinOverride: dropProtein });
    setBusy(false);
    if (r === 'failed' || r === 'invalid') setFailed(true);
    else onDone(r === 'sent' ? targetsUpdateCopy.saved : targetsUpdateCopy.pending);
  };
  const calOwn = update.calorieOverride != null && !dropCalories;
  const proteinOwn = update.proteinOverride != null && !dropProtein;
  return (
    <AdaptiveSheet open onClose={notNow} cover="bottom" inner="side" title={targetsUpdateCopy.title} testID="targets-update-sheet" returnFocusRef={returnFocusRef}>
      <View style={{ gap: 10 }}>
        <Text style={[body, { color: t.text }]}>{targetsUpdateCopy.body}</Text>
        <ChangeRow label={targetsUpdateCopy.calories} from={update.current.calories} to={calOwn ? update.current.calories : update.next.calories} unit="kcal" own={calOwn} />
        <ChangeRow label={targetsUpdateCopy.protein} from={update.current.proteinG} to={proteinOwn ? update.current.proteinG : update.next.proteinG} unit="g" own={proteinOwn} />
        {update.calorieOverride != null ? (
          <SwitchRow testID="targets-update-drop-calories" title={fmt(targetsUpdateCopy.dropCalories, { n: groupThousands(update.calorieOverride) })} on={dropCalories} onChange={setDropCalories} />
        ) : null}
        {update.proteinOverride != null ? (
          <SwitchRow testID="targets-update-drop-protein" title={fmt(targetsUpdateCopy.dropProtein, { n: update.proteinOverride })} on={dropProtein} onChange={setDropProtein} />
        ) : null}
        {update.calorieOverride != null || update.proteinOverride != null ? <Text style={[caption, { color: t.muted }]}>{targetsUpdateCopy.keepsOwn}</Text> : null}
        {failed ? (
          <Text accessibilityRole="alert" style={[body, { color: t.text }]}>
            {targetsUpdateCopy.failed}
          </Text>
        ) : null}
        <Button title={targetsUpdateCopy.update} busy={busy} onPress={() => void accept()} />
        <Button variant="plain" title={targetsUpdateCopy.notNow} disabled={busy} onPress={notNow} />
      </View>
    </AdaptiveSheet>
  );
}

/** Today's one calm banner (model.ts offerDue decides when). */
export function TargetsUpdateBanner({ onOpen, openRef }: { onOpen: () => void; openRef?: RefObject<ComponentRef<typeof View> | null> }) {
  const { t } = useTheme();
  return (
    <Pressable
      ref={openRef}
      testID="targets-update-banner"
      accessibilityRole="button"
      accessibilityLabel={targetsUpdateCopy.banner}
      onPress={onOpen}
      style={({ pressed }) => [styles.banner, { backgroundColor: pressed ? t.surfaceHi : t.surface }]}
    >
      <Icon name="tune" color={t.accent} />
      <Text style={[styles.bannerTitle, { color: t.text }]}>{targetsUpdateCopy.banner}</Text>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  change: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 10, flexWrap: 'wrap' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 10 },
  bannerTitle: { ...body, flex: 1, fontFamily: fonts.body600 },
});
