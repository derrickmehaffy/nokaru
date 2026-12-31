/**
 * "Add a lift" (lift library design, goal 2; copy docs/reference/lift-library.md §4): search,
 * body-area chips and an equipment choice, then the lifts this gym can do and, under "Not set up
 * at {gym}", the rest (still pickable). Lifts already in today's session aren't listed.
 *
 * Picking a not-set-up lift at a gym asks "{gym} doesn't have {equipment} in its list. Add it?":
 * Add to {gym} (`addEquipment`) or Just pick the lift. With no gym it just picks. Back to the list
 * returns with the search kept.
 *
 * The safeties gate (Security and the PM on #773): a lift that needs a rack whose safeties catch the
 * bar (the barbell back squat and bench press), at a gym whose rack isn't known to have them, asks
 * the equipment editor's rack question first. Yes adds it and marks the rack (`rackSafeties`), then
 * asks about any other missing equipment; No or Not sure adds nothing, says why, and offers the plan's
 * lifts for the same movement. The picker never marks safeties without that Yes.
 *
 * A bottom sheet on the cover screen, a side sheet on the inner one (AdaptiveSheet). Gym mode:
 * every target is at least 56 dp, and a chosen chip says so in words (selected, a check), never by
 * colour alone.
 */
import { useMemo, useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { BODY_AREAS, type BodyArea, type EquipmentFamily, type EquipmentProfileValue } from '@nokaru/shared';

import { gymsCopy } from '@/features/gyms/copy';
import { FAMILY_LABELS } from '@/features/gyms/equipment';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { copy, fmt, type CopyKey } from './copy';
import type { LiftInfo } from './library';
import { alternativesFor, missingFamilies, PICKER_FAMILIES, pickerList, safetiesGated, withRackSafeties } from './liftPicker';
import { useSheetKeyboardRoom } from './SetWeightSheet';
import { GYM_TARGET, GymButton } from './ui';

export interface LiftPickerSheetProps {
  equipment: EquipmentProfileValue;
  /** Ids already in today's session (inSessionIds). */
  hide: ReadonlySet<string>;
  /** The session's gym name; null with no gym (the groups say "this gym" and nothing is asked). */
  gymName: string | null;
  onClose: () => void;
  /**
   * A lift picked. `addEquipment`: Add to {gym}, the gym gets what the lift needs. `rackSafeties`:
   * the user said Yes to the rack question, so the rack is marked as catching the bar.
   */
  onPick: (id: string, opts?: { addEquipment?: boolean; rackSafeties?: boolean }) => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
  /**
   * The plan editor (training-plans.md §7a): any lift is picked as it is, with nothing asked and no
   * `addEquipment` or `rackSafeties`. A plan lift the gym lacks stays in the plan; the rack question
   * is asked on the gym day, when the lift is done (§7).
   */
  planning?: boolean;
}

const areaKey = (a: BodyArea | 'all') => `picker.area.${a}` as CopyKey;
const familyName = (f: string) => FAMILY_LABELS[f as EquipmentFamily] ?? f;
// An acronym keeps its case ("EZ curl bar", not "eZ curl bar")
export const inSentence = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** "barbell" / "barbell, rack": the families a lift needs, in words (a list for two or more: PM on #773). */
export function equipmentWords(families: readonly string[]): string {
  return families.map((f) => inSentence(familyName(f))).join(', ');
}

/** Families named without "a" or "an": plural, or "Other equipment" for a family this app doesn't know. */
const NO_ARTICLE = new Set(['dumbbells', 'bands', 'kettlebells']);

/**
 * "a leg curl machine" / "a barbell and a squat or power rack": the families a lift needs, in a sentence
 * ("Lying leg curl needs a leg curl machine.", QA 2 on #1198: one family read without an article).
 */
export function equipmentPhrase(families: readonly string[]): string {
  const words = families.map((f) => {
    const w = inSentence(familyName(f));
    if (NO_ARTICLE.has(f) || !Object.hasOwn(FAMILY_LABELS, f)) return w;
    return `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
  });
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
}

/**
 * "Add it?" for one family, "Add them?" for more (PM on #773): separate keys, never string surgery.
 * One family reads in a sentence, with "a" ("doesn't have a barbell", QA 2 on #1206); more are a list.
 */
export function addEquipAsk(gym: string, families: readonly string[]): string {
  const many = families.length > 1;
  return fmt(many ? 'picker.addEquip.ask.many' : 'picker.addEquip.ask', { gym, equipment: many ? equipmentWords(families) : equipmentPhrase(families) });
}

export function LiftPickerSheet({ equipment, hide, gymName, onClose, onPick, returnFocusRef, planning }: LiftPickerSheetProps) {
  const { t } = useTheme();
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<BodyArea | 'all'>('all');
  const [family, setFamily] = useState<string | 'any'>('any');
  const [equipOpen, setEquipOpen] = useState(false);
  // "Add it?" for a lift (and whether its rack was just said to have safeties), or the rack question
  const [asking, setAsking] = useState<{ lift: LiftInfo; rackSafeties: boolean } | null>(null);
  const [safety, setSafety] = useState<{ lift: LiftInfo; step: 'ask' | 'no' } | null>(null);
  const gym = gymName ?? copy['picker.gym.none'];
  // While the search keyboard is up (#1178): the filters fold to the chosen ones, so the results start
  // under the search field, and the list keeps room at its end to scroll every result above the keyboard
  const keyboard = useSheetKeyboardRoom();
  const typing = keyboard > 0;

  const { here, notSetUp } = useMemo(() => pickerList({ equipment, query, area, family, hide }), [equipment, query, area, family, hide]);
  const empty = here.length === 0 && notSetUp.length === 0;
  const clear = () => {
    setQuery('');
    setArea('all');
    setFamily('any');
  };

  const pick = (l: LiftInfo, setUp: boolean) => {
    if (planning) return onPick(l.id);
    if (safetiesGated(equipment, l.id)) return setSafety({ lift: l, step: 'ask' });
    if (setUp || !gymName || missingFamilies(equipment, l.id).length === 0) return onPick(l.id);
    setAsking({ lift: l, rackSafeties: false });
  };
  // Yes to the rack question: anything else the lift needs is asked about next, as for any lift
  const rackYes = (l: LiftInfo) => {
    setSafety(null);
    if (gymName && missingFamilies(withRackSafeties(equipment, null), l.id).length > 0) return setAsking({ lift: l, rackSafeties: true });
    onPick(l.id, { rackSafeties: true });
  };
  const back = () => {
    setAsking(null);
    setSafety(null);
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
      {safety?.step === 'ask' ? (
        <View testID="picker-safeties" style={{ gap: 12 }}>
          <Text style={[body, { color: t.text }]}>{fmt('picker.safeties.ask', { lift: safety.lift.name })}</Text>
          <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {gymsCopy['equip.rack.label']}
          </Text>
          <GymButton testID="picker-safeties-yes" label={gymsCopy['equip.rack.yes']} onPress={() => rackYes(safety.lift)} />
          <GymButton testID="picker-safeties-no" label={gymsCopy['equip.rack.no']} onPress={() => setSafety({ lift: safety.lift, step: 'no' })} />
          <GymButton testID="picker-safeties-notSure" label={gymsCopy['equip.attr.notSure']} onPress={() => setSafety({ lift: safety.lift, step: 'no' })} />
          <GymButton testID="picker-back" icon="arrow_back" label={copy['picker.back']} onPress={back} />
        </View>
      ) : safety?.step === 'no' ? (
        <View testID="picker-safeties-why" style={{ gap: 12 }}>
          <Text style={[body, { color: t.text }]}>{copy['picker.safeties.why']}</Text>
          {(() => {
            const alts = alternativesFor(equipment, safety.lift.id, hide);
            return alts.length > 0 ? (
              <View testID="picker-safeties-instead" style={{ gap: 8 }}>
                <Text style={[label, { color: t.muted }]}>{copy['picker.safeties.instead']}</Text>
                {alts.map((l) => row(l, true))}
              </View>
            ) : null;
          })()}
          <GymButton testID="picker-back" icon="arrow_back" label={copy['picker.back']} onPress={back} />
        </View>
      ) : asking ? (
        <View testID="picker-addEquip" style={{ gap: 12 }}>
          <Text style={[body, { color: t.text }]}>
            {addEquipAsk(gym, missingFamilies(asking.rackSafeties ? withRackSafeties(equipment, null) : equipment, asking.lift.id))}
          </Text>
          <GymButton
            testID="picker-addEquip-yes"
            primary
            label={fmt('picker.addEquip.yes', { gym })}
            onPress={() => onPick(asking.lift.id, { addEquipment: true, rackSafeties: asking.rackSafeties })}
          />
          <GymButton
            testID="picker-addEquip-no"
            label={copy['picker.addEquip.no']}
            onPress={() => onPick(asking.lift.id, asking.rackSafeties ? { rackSafeties: true } : undefined)}
          />
          <GymButton testID="picker-back" icon="arrow_back" label={copy['picker.back']} onPress={back} />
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
            {(['all', ...BODY_AREAS] as const)
              .filter((a) => !typing || (a === area && a !== 'all'))
              .map((a) => (
                <Chip key={a} testID={`picker-area-${a}`} text={copy[areaKey(a)]} on={area === a} onPress={() => setArea(a)} />
              ))}
          </View>
          {typing && family === 'any' ? null : (
            <Chip
              testID="picker-equip"
              text={`${copy['picker.equip']}: ${family === 'any' ? copy['picker.equip.any'] : familyName(family)}`}
              on={family !== 'any'}
              expanded={equipOpen}
              onPress={() => setEquipOpen((o) => !o)}
            />
          )}
          {equipOpen && !typing ? (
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
          {typing ? <View testID="picker-keyboard-room" style={{ height: keyboard }} /> : null}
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
