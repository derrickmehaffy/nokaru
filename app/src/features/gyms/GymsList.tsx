/**
 * Settings › My gyms, the list (brief §1.2). One row per live gym: the name, the
 * equipment summary with today's hours chip when hours are known ("Big-box gym · Open
 * until 10 pm", with ⓘ for holiday notes), and a ★ on the default (said in words to
 * screen readers too).
 * Long-press a row, or its overflow button, for Make default and Delete. Add gym is the
 * last row on the cover screen and a FAB in the list pane on the inner screen; at 20
 * live gyms it is disabled with gyms.limit.
 *
 * The caller places the parts: `frame` gets the list, the FAB (inner screen only) and
 * the overlay (menus, dialogs, the toast), which covers the whole screen.
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { Row } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { useIsWide } from '@/ui/layout';
import { gfmt, gymsCopy } from './copy';
import { effectiveDefault, MAX_GYMS, setDefaultGym, useGyms } from './data';
import { DeleteGymSheet } from './DeleteGymSheet';
import { HolidayInfoButton, useHoursChipText } from './HoursChip';
import { noticeDefaultSet, useGymsNotice, type GymsToast as ToastState } from './notice';
import type { GymRow } from './schema';
import { presetSummary } from './summary';

export const GYMS_PATH = '/settings/gyms';
/** The Add FAB's height (inner screen); a toast sits above it. */
const FAB_DP = 56;
/** Space under the cover list's last row: about one toast, so Add can scroll clear of it. */
export const TOAST_ROOM_DP = 80;
export const ADD_GYM_PATH = '/settings/gyms/add';

export interface GymsListParts {
  list: ReactNode;
  /** The Add FAB, inner screen only. */
  fab: ReactNode | null;
  overlay: ReactNode;
}

type Anchor = { x: number; y: number } | undefined;

const anchorOf = (e?: GestureResponderEvent): Anchor =>
  e?.nativeEvent && typeof e.nativeEvent.pageX === 'number' ? { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY } : undefined;

export function GymsList({
  frame,
  selected = null,
}: {
  frame: (parts: GymsListParts) => ReactElement;
  /** The gym shown in the detail pane: its clientId, or 'first' for the top row. */
  selected?: string | 'first' | null;
}) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const wide = useIsWide();
  const list = useGyms(db);
  const def = effectiveDefault(list);
  const atLimit = list.length >= MAX_GYMS;
  const selectedId = selected === 'first' ? (list[0]?.clientId ?? null) : selected;

  const [menu, setMenu] = useState<{ gym: GymRow; anchor: Anchor } | null>(null);
  const [confirm, setConfirm] = useState<{ gym: GymRow; anchor: Anchor } | null>(null);
  const [picking, setPicking] = useState(false);
  const [holiday, setHoliday] = useState<GymRow | null>(null);

  // Leaving My gyms drops any toast still showing.
  useEffect(() => () => useGymsNotice.getState().hide(), []);

  const open = (g: GymRow) => {
    const href = `${GYMS_PATH}/${g.clientId}` as const;
    if (wide) router.replace(href);
    else router.push(href);
  };
  const add = () => {
    if (!atLimit) router.push(ADD_GYM_PATH);
  };
  const makeDefault = (g: GymRow) => {
    setMenu(null);
    setPicking(false);
    setDefaultGym(db, g.clientId);
    noticeDefaultSet(g.name);
  };
  const deleted = (g: GymRow) => {
    if (wide && selectedId === g.clientId) router.replace(GYMS_PATH);
  };

  const rows =
    list.length === 0 ? (
      <View style={styles.empty}>
        <Text style={[body, { color: t.text }]}>{gymsCopy['gyms.empty']}</Text>
        <Button title={gymsCopy['gyms.empty.cta']} icon="add" onPress={add} />
      </View>
    ) : (
      <View style={{ gap: 10 }}>
        <View testID="gyms-card" style={[styles.card, { backgroundColor: t.surface }]}>
          {list.map((g, i) => (
            <GymListRow
              key={g.clientId}
              gym={g}
              isDefault={def?.clientId === g.clientId}
              selected={wide && selectedId === g.clientId}
              last={wide && i === list.length - 1}
              onOpen={() => open(g)}
              onMenu={(anchor) => setMenu({ gym: g, anchor })}
              onHoliday={() => setHoliday(g)}
            />
          ))}
          {wide ? null : (
            <Row
              icon="add"
              title={gymsCopy['gyms.add.row']}
              sub={atLimit ? gymsCopy['gyms.limit'] : undefined}
              disabled={atLimit}
              chevron={false}
              onPress={add}
              last
            />
          )}
        </View>
        {wide && atLimit ? <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{gymsCopy['gyms.limit']}</Text> : null}
        {/* Cover: room under the Add row, so it can scroll clear of a toast. */}
        {wide ? null : <View testID="gyms-toast-room" style={{ height: TOAST_ROOM_DP }} />}
      </View>
    );

  const fab = wide && list.length > 0 ? <AddFab disabled={atLimit} onPress={add} /> : null;

  const menuGym = menu?.gym;
  const overlay = (
    <>
      <AdaptiveSheet
        open={!!menu}
        onClose={() => setMenu(null)}
        cover="bottom"
        inner="anchored"
        anchor={menu?.anchor}
        title={menuGym?.name ?? ''}
        testID="gym-menu"
      >
        {menuGym ? (
          <View style={[styles.card, { backgroundColor: t.surface2 }]}>
            {def?.clientId === menuGym.clientId ? null : (
              <Row icon="star" title={gymsCopy['gyms.makeDefault']} chevron={false} onPress={() => makeDefault(menuGym)} />
            )}
            <Row
              icon="delete"
              title={gymsCopy['gyms.delete.yes']}
              chevron={false}
              onPress={() => {
                setMenu(null);
                setConfirm({ gym: menuGym, anchor: menu?.anchor });
              }}
              last
            />
          </View>
        ) : null}
      </AdaptiveSheet>
      <DeleteGymSheet
        gym={confirm?.gym ?? null}
        anchor={confirm?.anchor}
        inner="anchored"
        onClose={() => setConfirm(null)}
        onDeleted={deleted}
      />
      <AdaptiveSheet
        open={picking}
        onClose={() => setPicking(false)}
        cover="bottom"
        inner="side"
        title={gymsCopy['gyms.default.pick']}
        testID="gym-pick-default"
      >
        <View style={[styles.card, { backgroundColor: t.surface2 }]}>
          {list.map((g, i) => (
            <Row
              key={g.clientId}
              icon={def?.clientId === g.clientId ? 'star' : 'radio_button_unchecked'}
              title={g.name}
              sub={def?.clientId === g.clientId ? `${presetSummary(g)} · ${gymsCopy['gyms.row.default']}` : presetSummary(g)}
              chevron={false}
              onPress={() => makeDefault(g)}
              last={i === list.length - 1}
            />
          ))}
        </View>
      </AdaptiveSheet>
      <AdaptiveSheet
        open={holiday !== null}
        onClose={() => setHoliday(null)}
        cover="bottom"
        inner="side"
        title={gymsCopy['hours.holiday.label']}
        testID="gym-holiday"
      >
        {holiday ? (
          <>
            <Text style={[label, { color: t.muted }]}>{holiday.name}</Text>
            <Text style={[body, { color: t.text }]}>{holiday.holidayNotes}</Text>
          </>
        ) : null}
      </AdaptiveSheet>
      <GymsToastView onChange={() => setPicking(true)} aboveFab={fab !== null} />
    </>
  );

  return frame({ list: rows, fab, overlay });
}

function GymListRow({
  gym,
  isDefault,
  selected,
  last,
  onOpen,
  onMenu,
  onHoliday,
}: {
  gym: GymRow;
  isDefault: boolean;
  selected: boolean;
  last: boolean;
  onOpen: () => void;
  onMenu: (anchor: Anchor) => void;
  onHoliday: () => void;
}) {
  const { t } = useTheme();
  const chip = useHoursChipText(gym);
  const summary = chip ? `${presetSummary(gym)} · ${chip}` : presetSummary(gym);
  return (
    <Pressable
      testID={`gym-row-${gym.clientId}`}
      accessibilityRole="button"
      accessibilityLabel={[gym.name, isDefault ? gymsCopy['gyms.row.default'] : null, summary].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={onOpen}
      onLongPress={(e) => onMenu(anchorOf(e))}
      style={({ pressed }) => [
        styles.row,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
        selected && { backgroundColor: t.surfaceHi, borderLeftWidth: 3, borderLeftColor: t.accent },
        { opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={styles.rowText}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {isDefault ? (
            <Text testID="gym-default-star" style={{ color: t.gold }}>
              {'★'}
            </Text>
          ) : null}
          {isDefault ? ' ' : null}
          <Text>{gym.name}</Text>
        </Text>
        <Text style={[label, { color: t.muted }]}>{summary}</Text>
      </View>
      {chip && gym.holidayNotes ? <HolidayInfoButton label={gfmt('hours.holiday.for', { gym: gym.name })} onPress={onHoliday} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gfmt('gyms.row.more', { gym: gym.name })}
        onPress={(e) => onMenu(anchorOf(e))}
        hitSlop={4}
        style={styles.more}
      >
        <Icon name="more_vert" color={t.muted} />
      </Pressable>
    </Pressable>
  );
}

function AddFab({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const { t } = useTheme();
  // Clear of the system bars (the app draws edge to edge).
  const insets = useSafeAreaInsets();
  return (
    <Pressable
      testID="gyms-fab"
      accessibilityRole="button"
      accessibilityLabel={gymsCopy['gyms.add.row']}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.fab,
        { bottom: insets.bottom + 24 },
        { backgroundColor: disabled ? t.surface2 : t.accent, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Icon name="add" color={disabled ? t.muted : t.onAccent} />
      <Text style={[label, { color: disabled ? t.muted : t.onAccent, fontFamily: fonts.body600 }]}>
        {gymsCopy['gyms.add.row']}
      </Text>
    </Pressable>
  );
}

/**
 * The My gyms toast (useGymsNotice): quiet, at the bottom, with "Change" when the default
 * moved; it hides itself after a few seconds. Rendered by the list and, on the cover
 * screen, by the detail too (the list is under it there).
 */
export function GymsToastView({ onChange, aboveFab = false }: { onChange?: () => void; aboveFab?: boolean }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const state = useGymsNotice((s) => s.toast);
  const seq = useGymsNotice((s) => s.seq);
  const hide = useGymsNotice((s) => s.hide);
  useToastTimer(state, seq, hide);
  if (!state) return null;
  const action = state.change && onChange ? state.change : null;
  return (
    <View pointerEvents="box-none" style={[styles.toastWrap, { bottom: insets.bottom + 24 + (aboveFab ? FAB_DP + 16 : 0) }]}>
      <View
        testID="toast"
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={[styles.toast, { backgroundColor: t.surfaceHi }]}
      >
        <Text style={[label, { color: t.text, flexShrink: 1 }]}>{state.message}</Text>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => {
              hide();
              onChange?.();
            }}
            style={styles.toastAction}
          >
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function useToastTimer(state: ToastState | null, seq: number, onHide: () => void) {
  const hide = useRef(onHide);
  useEffect(() => {
    hide.current = onHide;
  }, [onHide]);
  const reader = useScreenReader();
  useEffect(() => {
    if (!state) return;
    // A toast with an action stays while a screen reader is on (there's no telling how
    // long it takes to reach "Change"); it goes with the next toast or when My gyms is left.
    if (state.change && reader) return;
    // Longer with an action, so there is time to reach it.
    const timer = setTimeout(() => hide.current(), state.change ? 6000 : 2500);
    return () => clearTimeout(timer);
  }, [state, seq, reader]);
}

/** Whether a screen reader (TalkBack) is on, kept current. */
function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve(AccessibilityInfo.isScreenReaderEnabled())
      .then((v) => {
        if (live) setOn(v === true);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return on;
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, overflow: 'hidden' },
  empty: { gap: 16, padding: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 18, paddingRight: 6, paddingVertical: 10, minHeight: 64 },
  rowText: { flex: 1, gap: 2 },
  more: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radii.full },
  fab: {
    position: 'absolute',
    right: 16,
    minHeight: FAB_DP,
    paddingHorizontal: 18,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 4,
  },
  toastWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: radii.full,
    paddingLeft: 18,
    paddingRight: 8,
    minHeight: 48,
    maxWidth: 480,
  },
  toastAction: { minHeight: 48, minWidth: 48, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
});
