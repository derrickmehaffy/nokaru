/**
 * The gym picker (brief §3.1, §5): "Where are you training today?", the gyms (the default
 * first), "+ Add a gym" and "No gym set" (the big-box plan). A bottom sheet on the cover
 * screen; at 600 dp and up a menu anchored under the chip.
 *
 * Picking the default gym, or No gym set, is the choice. Picking any other gym first asks
 * "Use {gym} for:" This session, or Until {date} (7 days from today), inline under that
 * gym's row, in the same sheet or menu.
 *
 * Gym mode: every row and button is at least 56 dp. The chosen gym is said in words
 * (selected), with a filled check, never by colour alone.
 */
import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import { effectiveDefault } from '@/features/gyms/data';
import { gymsCopy } from '@/features/gyms/copy';
import { useHoursChipText } from '@/features/gyms/HoursChip';
import type { GymRow } from '@/features/gyms/schema';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label } from '@/theme/type';
import { AdaptiveSheet, SheetRoot } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import type { Anchor } from './GymChip';
import { defaultTripUntil, type GymPick } from './gymToday';
import { shortDate } from './plan';
import { GYM_TARGET, GymButton } from './ui';

export interface GymPickerProps {
  open: boolean;
  onClose: () => void;
  /** Live gyms, the default first (listGyms). */
  gyms: GymRow[];
  /** The gym shown as chosen: a clientId, or null for No gym set. */
  selected: string | null;
  today: string;
  anchor?: Anchor;
  /** Open on this gym with its question showing (the return from + Add a gym). */
  ask?: string | null;
  onPick: (p: GymPick) => void;
  onAdd: () => void;
}

export function GymPicker({ open, onClose, gyms, selected, today, anchor, ask = null, onPick, onAdd }: GymPickerProps) {
  const { t } = useTheme();
  const [asking, setAsking] = useState<string | null>(ask);
  // Each opening starts from the caller's `ask` (usually none): adjusted while rendering.
  const [seen, setSeen] = useState({ open, ask });
  if (seen.open !== open || seen.ask !== ask) {
    setSeen({ open, ask });
    if (open) setAsking(ask);
  }
  const def = effectiveDefault(gyms);
  const until = defaultTripUntil(today);
  // The check mark and `selected` stay on the actual choice; the gym whose question is
  // open is only `expanded` until This session or Until is chosen.
  const shown = selected;

  const choose = (g: GymRow) => {
    if (def && g.clientId === def.clientId) onPick({ gymClientId: g.clientId });
    else setAsking(asking === g.clientId ? null : g.clientId);
  };

  return (
    // In a transparent window of its own: the chip's window position is the menu's anchor,
    // and the sheet covers the whole screen wherever the host renders it (the Move card
    // sits inside a scroll view). Android Back closes it. The sheet host is inside the Modal: the
    // app's root host would draw the sheet in the main window, under this one (unreachable).
    <Modal
      visible={open}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <SheetRoot>
        <AdaptiveSheet
          open={open}
          onClose={onClose}
          cover="bottom"
          inner="anchored"
          anchor={anchor}
          title={copy['session.gym.pick']}
          testID="gym-picker"
        >
          {gyms.map((g) => (
            <View key={g.clientId} style={{ gap: 8 }}>
              <GymRowButton
                gym={g}
                selected={shown === g.clientId}
                expanded={asking === g.clientId && !(def && def.clientId === g.clientId)}
                onPress={() => choose(g)}
              />
              {asking === g.clientId && !(def && def.clientId === g.clientId) ? (
                <View testID="gym-usefor" style={{ gap: 8, paddingLeft: 8 }}>
                  <Text style={[body, { color: t.text }]}>{fmt('session.gym.useFor', { gym: g.name })}</Text>
                  <GymButton
                    testID="gym-usefor-session"
                    primary
                    label={copy['session.gym.thisSession']}
                    onPress={() => onPick({ gymClientId: g.clientId })}
                  />
                  <GymButton
                    testID="gym-usefor-until"
                    label={fmt('session.gym.until', { date: shortDate(until) })}
                    onPress={() => onPick({ gymClientId: g.clientId, until })}
                  />
                </View>
              ) : null}
            </View>
          ))}
          <PickerRow testID="gym-pick-add" icon="add" text={gymsCopy['gyms.add.title']} onPress={onAdd} />
          <PickerRow
            testID="gym-pick-none"
            icon={shown === null ? 'check_circle' : 'radio_button_unchecked'}
            filled={shown === null}
            text={gymsCopy['gyms.none.label']}
            selected={shown === null}
            onPress={() => onPick({ gymClientId: null })}
          />
        </AdaptiveSheet>
      </SheetRoot>
    </Modal>
  );
}

function GymRowButton({
  gym,
  selected,
  expanded,
  onPress,
}: {
  gym: GymRow;
  selected: boolean;
  expanded: boolean;
  onPress: () => void;
}) {
  const hours = useHoursChipText(gym);
  return (
    <PickerRow
      testID={`gym-pick-${gym.clientId}`}
      icon={selected ? 'check_circle' : 'radio_button_unchecked'}
      filled={selected}
      text={gym.name}
      detail={hours}
      selected={selected}
      expanded={expanded}
      onPress={onPress}
    />
  );
}

function PickerRow({
  testID,
  icon,
  filled,
  text,
  detail,
  selected,
  expanded,
  onPress,
}: {
  testID: string;
  icon: string;
  filled?: boolean;
  text: string;
  detail?: string | null;
  selected?: boolean;
  /** Its "Use {gym} for:" question is open under it (not a choice yet). */
  expanded?: boolean;
  onPress: () => void;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={
        selected === undefined ? undefined : expanded === undefined ? { selected } : { selected, expanded }
      }
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: radii.md,
        backgroundColor: selected || expanded ? t.surfaceHi : t.surface2,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} filled={filled} color={selected ? t.accent : t.text} />
      <View style={{ flex: 1 }}>
        <Text style={[body, { color: t.text }]}>{text}</Text>
        {detail ? <Text style={[label, { color: t.muted }]}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}
