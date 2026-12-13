/**
 * "Add a lift" (lift library design, goal 2; copy docs/reference/lift-library.md §4): search,
 * body-area chips and an equipment choice, then the lifts this gym can do and, under "Not set up
 * at {gym}", the rest (still pickable). Lifts already in today's session aren't listed.
 *
 * Picking a not-set-up lift at a gym asks "{gym} doesn't have {equipment} in its list. Add it?":
 * Add to {gym} (onPickAddingEquipment) or Just pick the lift (onPick). With no gym it just picks.
 *
 * A bottom sheet on the cover screen, a side sheet on the inner one (AdaptiveSheet). Gym mode:
 * every target is at least 56 dp, and a chosen chip says so in words (selected, a check), never by
 * colour alone.
 */
import { useMemo, useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { BODY_AREAS, type BodyArea, type EquipmentFamily, type EquipmentProfileValue } from '@nokaru/shared';

import { FAMILY_LABELS } from '@/features/gyms/equipment';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { copy, fmt, type CopyKey } from './copy';
import type { LiftInfo } from './library';
import { missingFamilies, PICKER_FAMILIES, pickerList } from './liftPicker';
import { GYM_TARGET, GymButton } from './ui';

export interface LiftPickerSheetProps {
  equipment: EquipmentProfileValue;
  /** Ids already in today's session (inSessionIds). */
  hide: ReadonlySet<string>;
  /** The session's gym name; null with no gym (the groups say "this gym" and nothing is asked). */
  gymName: string | null;
  onClose: () => void;
  onPick: (id: string) => void;
  /** Add to {gym}: the gym gets what the lift needs, then the lift is added. */
  onPickAddingEquipment: (id: string) => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

const areaKey = (a: BodyArea | 'all') => `picker.area.${a}` as CopyKey;
const familyName = (f: string) => FAMILY_LABELS[f as EquipmentFamily] ?? f;
const inSentence = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "a barbell" / "a barbell and a rack": the families a lift needs, in words. */
export function equipmentWords(families: readonly string[]): string {
  const words = families.map((f) => inSentence(familyName(f)));
  if (words.length <= 1) return words[0] ?? '';
  return fmt('picker.addEquip.and', { a: words.slice(0, -1).join(', '), b: words[words.length - 1] });
}

export function LiftPickerSheet({ equipment, hide, gymName, onClose, onPick, onPickAddingEquipment, returnFocusRef }: LiftPickerSheetProps) {
  const { t } = useTheme();
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<BodyArea | 'all'>('all');
  const [family, setFamily] = useState<string | 'any'>('any');
  const [equipOpen, setEquipOpen] = useState(false);
  const [asking, setAsking] = useState<LiftInfo | null>(null);
  const gym = gymName ?? copy['picker.gym.none'];

  const { here, notSetUp } = useMemo(() => pickerList({ equipment, query, area, family, hide }), [equipment, query, area, family, hide]);
  const empty = here.length === 0 && notSetUp.length === 0;
  const clear = () => {
    setQuery('');
    setArea('all');
    setFamily('any');
  };

  const pick = (l: LiftInfo, setUp: boolean) => {
    if (setUp || !gymName || missingFamilies(equipment, l.id).length === 0) return onPick(l.id);
    setAsking(l);
  };

  const row = (l: LiftInfo, setUp: boolean) => (
    <Pressable
      key={l.id}
      testID={`picker-lift-${l.id}`}
      accessibilityRole="button"
      accessibilityLabel={(() => {
        const said = fmt('picker.a11y.lift', { lift: l.name, area: copy[areaKey(l.bodyArea)], equipment: l.equipment });
        return setUp ? said : fmt('picker.a11y.notSetUp', { label: said, gym });
      })()}
      onPress={() => pick(l, setUp)}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        justifyContent: 'center',
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: radii.md,
        backgroundColor: t.surface2,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text style={[body, { color: t.text }]}>{l.name}</Text>
      <Text style={[label, { color: t.muted }]}>{l.equipment}</Text>
    </Pressable>
  );

  return (
    <AdaptiveSheet open onClose={onClose} cover="bottom" inner="side" title={copy['picker.title']} testID="lift-picker" returnFocusRef={returnFocusRef}>
      {asking ? (
        <View testID="picker-addEquip" style={{ gap: 12 }}>
          <Text style={[body, { color: t.text }]}>
            {fmt('picker.addEquip.ask', { gym, equipment: equipmentWords(missingFamilies(equipment, asking.id)) })}
          </Text>
          <GymButton testID="picker-addEquip-yes" primary label={fmt('picker.addEquip.yes', { gym })} onPress={() => onPickAddingEquipment(asking.id)} />
          <GymButton testID="picker-addEquip-no" label={copy['picker.addEquip.no']} onPress={() => onPick(asking.id)} />
          <GymButton testID="picker-addEquip-back" icon="arrow_back" label={copy['picker.back']} onPress={() => setAsking(null)} />
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <TextInput
            testID="picker-search"
            accessibilityLabel={copy['picker.search']}
            value={query}
            onChangeText={setQuery}
            placeholder={copy['picker.search']}
            placeholderTextColor={t.muted}
            autoCorrect={false}
            returnKeyType="search"
            maxFontSizeMultiplier={1.6}
            style={[body, { color: t.text, minHeight: GYM_TARGET, paddingHorizontal: 12, borderRadius: radii.md, backgroundColor: t.surface2 }]}
          />
          <View testID="picker-areas" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(['all', ...BODY_AREAS] as const).map((a) => (
              <Chip key={a} testID={`picker-area-${a}`} text={copy[areaKey(a)]} on={area === a} onPress={() => setArea(a)} />
            ))}
          </View>
          <Chip
            testID="picker-equip"
            text={`${copy['picker.equip']}: ${family === 'any' ? copy['picker.equip.any'] : familyName(family)}`}
            on={family !== 'any'}
            expanded={equipOpen}
            onPress={() => setEquipOpen((o) => !o)}
          />
          {equipOpen ? (
            <View testID="picker-families" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(['any', ...PICKER_FAMILIES] as const).map((f) => (
                <Chip
                  key={f}
                  testID={`picker-family-${f}`}
                  text={f === 'any' ? copy['picker.equip.any'] : familyName(f)}
                  on={family === f}
                  onPress={() => {
                    setFamily(f);
                    setEquipOpen(false);
                  }}
                />
              ))}
            </View>
          ) : null}

          {empty ? (
            <View testID="picker-empty" style={{ gap: 8 }}>
              <Text style={[body, { color: t.text }]}>{fmt('picker.empty', { query })}</Text>
              <Text style={[label, { color: t.muted }]}>{copy['picker.empty.sub']}</Text>
              <GymButton testID="picker-clear" label={copy['picker.empty.clear']} onPress={clear} />
            </View>
          ) : null}
          {here.length > 0 ? (
            <View testID="picker-here" style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
                {fmt('picker.group.here', { gym })}
              </Text>
              {here.map((l) => row(l, true))}
            </View>
          ) : null}
          {notSetUp.length > 0 ? (
            <View testID="picker-notSetUp" style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
                {fmt('picker.group.notSetUp', { gym })}
              </Text>
              <Text style={[label, { color: t.muted }]}>{copy['picker.group.notSetUp.sub']}</Text>
              {notSetUp.map((l) => row(l, false))}
            </View>
          ) : null}
        </View>
      )}
    </AdaptiveSheet>
  );
}

/** A filter chip: the chosen one is `selected`, with a filled check, never colour alone. */
function Chip({ testID, text, on, expanded, onPress }: { testID: string; text: string; on: boolean; expanded?: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: on, ...(expanded !== undefined ? { expanded } : {}) }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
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
