/**
 * The swap sheet (brief §3.3, §5, D7): "Instead of {machine}", a two-chip reason (Busy
 * right now, the default; Not at this gym), then the options this gym can do, each with
 * its picture and what it needs.
 *
 *  - Not at this gym asks "Remove {family} from {gym}?" (Remove / Keep), first asking
 *    which one when the exercise needs two families. With no gym for this session it
 *    offers "Set up your gym so Nokaru remembers this." instead.
 *  - With no options left: "Nothing else free here right now. Skip this one for today."
 *    with Skip and Wait.
 *
 * A bottom sheet on the cover screen, a side sheet over the right of the logger at 600 dp
 * and up, so the slots stay in view (AdaptiveSheet; Android Back closes it). Gym mode:
 * every target is at least 56 dp; the reason and the chosen family are said in words
 * (selected, with a check), never by colour alone; no red, no warning icon.
 */
import { useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { EquipmentFamily, GymPlates } from '@nokaru/shared';

import { gfmt, gymsCopy } from '@/features/gyms/copy';
import { FAMILY_LABELS } from '@/features/gyms/equipment';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import { hasDoneSet, type GymDraft } from './draft';
import { exerciseInfo, type SlotId } from './library';
import { familiesToAsk, swapOptions } from './swap';
import { weightBasisOf, weightBasisText } from './weightBasis';
import { GYM_TARGET, GymButton } from './ui';

export type SwapReason = 'busy' | 'missing';

export interface SwapSheetProps {
  slot: SlotId;
  draft: GymDraft;
  /** The session's gym name while it is a live gym; null for none (offers Add a gym instead). */
  gymName: string | null;
  onClose: () => void;
  onPick: (exercise: string, reason: SwapReason) => void;
  onRemove: (family: EquipmentFamily) => void;
  onAddGym: (family: EquipmentFamily) => void;
  onSkip: () => void;
  /** Do later (D12): the slot moves after the last unfinished one; absent hides it. */
  onLater?: () => void;
  /** The control that opened it (the card's ⋯): the screen reader's focus goes back there on close. */
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The gym's plates (null: none listed): whether a machine's weight is a stack or plates (weightBasis.ts). */
  plates?: GymPlates | null;
}

/** "Leg press machine" in the middle of a sentence: "Remove leg press machine from …". */
const inSentence = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function SwapSheet({ slot, draft, gymName, onClose, onPick, onRemove, onAddGym, onSkip, onLater, returnFocusRef, plates = null }: SwapSheetProps) {
  // "Needs: dumbbells + bench · per dumbbell": what each option's weight means too (1.9.1)
  const needsLine = (id: string, equipment: string) =>
    [fmt('lift.swap.needs', { equipment }), weightBasisText(weightBasisOf(id, plates))].filter(Boolean).join(' · ');
  const { t } = useTheme();
  const [reason, setReason] = useState<SwapReason>('busy');
  const [kept, setKept] = useState(false);
  const families = familiesToAsk(draft, slot);
  const [family, setFamily] = useState<EquipmentFamily | null>(null);
  const asked = families.length === 1 ? families[0] : family;
  const options = swapOptions(draft, slot);
  const machine = exerciseInfo(slot)!.name;
  // Once a set is logged here, the slot stays on what was done: Wait or Do later only.
  const logged = hasDoneSet(draft.exercises[slot]);

  return (
    <AdaptiveSheet
      open
      onClose={onClose}
      cover="bottom"
      inner="side"
      title={fmt('lift.swap.instead', { machine })}
      testID={`swap-sheet-${slot}`}
      returnFocusRef={returnFocusRef}
    >
      {logged ? (
        <View testID={`swap-sheet-${slot}`} style={{ gap: 12 }}>
          <Text testID="swap-logged" style={[body, { color: t.text }]}>
            {copy['lift.swap.logged']}
          </Text>
          <GymButton testID="swap-wait" label={copy['lift.swap.wait']} onPress={onClose} />
          {onLater ? (
            <GymButton testID="swap-later" icon="schedule" label={copy['lift.swap.later']} onPress={onLater} />
          ) : null}
        </View>
      ) : (
        <View testID={`swap-sheet-${slot}`} style={{ gap: 12 }}>
          <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <ReasonChip testID="swap-reason-busy" text={copy['lift.swap.reason.busy']} on={reason === 'busy'} onPress={() => setReason('busy')} />
            <ReasonChip
              testID="swap-reason-missing"
              text={copy['lift.swap.reason.missing']}
              on={reason === 'missing'}
              onPress={() => setReason('missing')}
            />
          </View>

          {reason === 'missing' && !kept && families.length > 0 ? (
            <View testID="swap-notHere" style={{ gap: 8, padding: 12, borderRadius: radii.md, backgroundColor: t.surfaceHi }}>
              {families.length > 1 ? (
                <>
                  <Text style={[body, { color: t.text }]}>{copy['lift.swap.notHere.which']}</Text>
                  {families.map((f) => (
                    <ReasonChip key={f} testID={`swap-family-${f}`} text={FAMILY_LABELS[f]} on={family === f} onPress={() => setFamily(f)} />
                  ))}
                </>
              ) : null}
              {asked && gymName ? (
                <>
                  <Text style={[body, { color: t.text }]}>
                    {gfmt('equip.notHere.confirm', { family: inSentence(FAMILY_LABELS[asked]), gym: gymName })}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <GymButton
                      testID="swap-notHere-remove"
                      primary
                      label={gymsCopy['equip.notHere.confirm.yes']}
                      onPress={() => onRemove(asked)}
                      style={{ flexGrow: 1 }}
                    />
                    <GymButton
                      testID="swap-notHere-keep"
                      label={gymsCopy['equip.notHere.confirm.no']}
                      onPress={() => setKept(true)}
                      style={{ flexGrow: 1 }}
                    />
                  </View>
                </>
              ) : null}
              {asked && !gymName ? (
                <GymButton testID="swap-notHere-addGym" label={gymsCopy['equip.notHere.addGym']} onPress={() => onAddGym(asked)} />
              ) : null}
            </View>
          ) : null}

          {options.length === 0 ? (
            <View testID="swap-none" style={{ gap: 8 }}>
              <Text style={[body, { color: t.text }]}>{copy['lift.swap.none']}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <GymButton testID="swap-skip" label={copy['lift.swap.skip']} onPress={onSkip} style={{ flexGrow: 1 }} />
                <GymButton testID="swap-wait" label={copy['lift.swap.wait']} onPress={onClose} style={{ flexGrow: 1 }} />
              </View>
            </View>
          ) : (
            options.map((o) => (
              <Pressable
                key={o.id}
                testID={`swap-${slot}-${o.isMain ? 'machine' : o.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${o.name}, ${needsLine(o.id, o.equipment)}`}
                onPress={() => onPick(o.id, reason)}
                style={({ pressed }) => ({
                  minHeight: GYM_TARGET,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingVertical: 8,
                  paddingHorizontal: 12,
                  borderRadius: radii.md,
                  backgroundColor: t.surface2,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[body, { color: t.text }]}>{o.name}</Text>
                  <Text style={[label, { color: t.muted }]}>{needsLine(o.id, o.equipment)}</Text>
                </View>
              </Pressable>
            ))
          )}
          {reason === 'busy' && onLater ? (
            <GymButton testID="swap-later" icon="schedule" label={copy['lift.swap.later']} onPress={onLater} />
          ) : null}
          <GymButton testID="swap-close" label={copy['stop.close']} onPress={onClose} />
        </View>
      )}
    </AdaptiveSheet>
  );
}

/** A two-way choice in words: the chosen one is `selected`, with a filled check. */
function ReasonChip({ testID, text, on, onPress }: { testID: string; text: string; on: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        flexGrow: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: on ? t.accent : t.border,
        backgroundColor: on ? t.surfaceHi : t.surface2,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={on ? 'check_circle' : 'radio_button_unchecked'} filled={on} color={on ? t.accent : t.muted} />
      <Text style={[body, { color: t.text, flexShrink: 1 }]}>{text}</Text>
    </Pressable>
  );
}
