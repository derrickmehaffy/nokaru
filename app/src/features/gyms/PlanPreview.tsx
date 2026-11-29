/**
 * "What you'll do here" (brief §1.4, §5): the 6 slots resolved by the shared
 * selectExercise, then the warm-up and the incline walk from selectCardio. Read-only and
 * derived on every render, so in the equipment editor it follows every tick. Tapping a
 * slot shows its options (SlotOptionsSheet).
 */
import { StyleSheet, Text, View } from 'react-native';
import { EQUIPMENT_DATA, canDo, type CardioSelection } from '@nokaru/shared';

import { fmt } from '@/features/gym/copy';
import { candidatesFor, exerciseInfo, type SlotId } from '@/features/gym/library';
import { Row, Section } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { ExerciseImage } from '@/ui/ExerciseImage';
import { gfmt, gymsCopy } from './copy';
import { FAMILY_LABELS } from './equipment';
import { previewFor } from './preview';
import type { EquipmentProfileValue } from './schema';

const machineName = (slot: SlotId) => exerciseInfo(slot)?.name ?? slot;

/** A cardio pick's words: the family's label, or the brisk-walk fallback (cardio.fallback). */
function cardioText(c: CardioSelection): string {
  if (c.equipment === null) return '—';
  if (c.equipment === 'brisk-walk-or-march') return fmt('cardio.fallback');
  return FAMILY_LABELS[c.equipment as keyof typeof FAMILY_LABELS] ?? c.equipment;
}

/** One slot's row: what is done there, and why when it isn't the usual machine. */
export function slotLine(slot: SlotId, exercise: string | null, status: string): { title: string; sub?: string } {
  const machine = machineName(slot);
  if (exercise === null) return { title: fmt('lift.skip.row', { machine }) };
  const name = exerciseInfo(exercise)?.name ?? exercise;
  if (status === 'main') return { title: name };
  return { title: name, sub: fmt('lift.swap.instead', { machine }) };
}

export function PlanPreview({ equipment, onSlot }: { equipment: EquipmentProfileValue; onSlot: (slot: SlotId) => void }) {
  const p = previewFor(equipment);
  const incline =
    p.inclineWalk.equipment === null
      ? fmt('cardio.incline.unavailable')
      : gfmt('gyms.preview.incline.cap', { n: (p.inclineWalk as { maxInclinePct: number }).maxInclinePct });
  return (
    <View testID="plan-preview">
      <Section title={gymsCopy['gyms.preview.title']}>
        {p.slots.map(({ slot, selection }) => {
          const line = slotLine(slot, selection.exercise, selection.status);
          return (
            <Row
              key={slot}
              testID={`preview-${slot}`}
              icon={selection.exercise === null ? 'remove' : 'fitness_center'}
              title={line.title}
              sub={line.sub}
              onPress={() => onSlot(slot)}
            />
          );
        })}
        <Row testID="preview-warmup" icon="directions_bike" title={fmt('warmup.title')} sub={cardioText(p.warmup)} />
        <Row testID="preview-incline" icon="directions_walk" title={gymsCopy['gyms.preview.incline']} sub={incline} last />
      </Section>
    </View>
  );
}

/** What an exercise needs, in words: "Needs: Dumbbells, Adjustable weight bench". */
function needsText(exerciseId: string): string {
  const needs = (EQUIPMENT_DATA.requirements as unknown as Record<string, readonly (readonly [string, Record<string, unknown>])[]>)[exerciseId] ?? [];
  const words = needs.map(([family, need]) => {
    if (family === 'bench' && need.adjustable === true) return gymsCopy['equip.needs.adjustableBench'];
    if (family === 'leg-curl' && typeof need.variant === 'string') {
      return gfmt('equip.needs.legCurl', { variant: gymsCopy[need.variant === 'seated' ? 'equip.legCurl.seated' : 'equip.legCurl.lying'].toLowerCase() });
    }
    return FAMILY_LABELS[family as keyof typeof FAMILY_LABELS] ?? family;
  });
  return fmt('lift.swap.needs', { equipment: words.join(', ') });
}

/** A slot's options, in library order, each with its image placeholder and whether it's possible here. */
export function SlotOptionsSheet({
  slot,
  equipment,
  onClose,
}: {
  slot: SlotId | null;
  equipment: EquipmentProfileValue;
  onClose: () => void;
}) {
  const { t } = useTheme();
  const picked = slot ? previewFor(equipment).slots.find((s) => s.slot === slot)?.selection.exercise : null;
  return (
    <AdaptiveSheet open={slot !== null} onClose={onClose} cover="bottom" inner="side" title={slot ? machineName(slot) : ''} testID="slot-options">
      {slot
        ? candidatesFor(slot).map((ex) => {
            const possible = canDo(equipment, ex.id);
            const status = ex.id === picked ? gymsCopy['gyms.preview.picked'] : possible ? gymsCopy['gyms.preview.possible'] : needsText(ex.id);
            return (
              <View
                key={ex.id}
                testID={`option-${ex.id}`}
                accessible
                accessibilityLabel={`${ex.name}, ${status}`}
                style={[styles.option, { backgroundColor: ex.id === picked ? t.surfaceHi : 'transparent' }]}
              >
                <ExerciseImage imageId={ex.imageId} name={ex.name} testID={`image-${ex.id}`} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[body, { color: t.text, fontFamily: ex.id === picked ? fonts.body600 : fonts.body500 }]}>{ex.name}</Text>
                  <Text style={[caption, { color: t.muted }]}>{status}</Text>
                </View>
              </View>
            );
          })
        : null}
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: radii.md, paddingHorizontal: 8, paddingVertical: 6 },
});
