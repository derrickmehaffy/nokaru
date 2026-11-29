/**
 * Add a gym (brief §1.3, §5): a name (the one required field), the five preset cards with
 * big-box pre-selected, and "Make this my default". Save writes the row and one create op
 * locally (never awaiting the network), then returns to where the flow started. Hours,
 * membership, check-in and location are on the detail screen, not here.
 *
 *  - Cover screen: "Check equipment" opens screen 2, the checklist (add-equipment).
 *  - Inner screen: one screen, the name and presets on the left and the checklist on the
 *    right, so the preset's ticks show live.
 *  - Either way the gym is created with the edited equipment, in one create.
 *
 * The default switch:
 *  - untouched, it shows the automatic value: on for the first gym, but only once the
 *    device has completed a gyms pull (before that the server may already hold a
 *    default, the same gate as createGym). It updates live if that pull lands while the
 *    screen is open;
 *  - Save always sends what the switch shows, so what you see is what is saved.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { ApiError } from '@/api/client';
import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { hasPulled } from '@/data/syncMarks';
import { useAddGymDraft } from '@/state/addGymDraft';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts, sectionLabel } from '@/theme/type';
import { useIsWide } from '@/ui/layout';
import { gymsCopy } from './copy';
import * as data from './data';
import { applyPreset } from './equipment';
import { EquipmentChecklist, usePresetSwitch, type EquipmentValue } from './EquipmentEditor';
import { GymsToastView } from './GymsList';
import { useGymsNotice } from './notice';
import { PresetCards } from './PresetCards';
import { Columns, GymField, GymFrame, SwitchRow } from './ui';

const GYMS_PATH = '/settings/gyms';
export const ADD_EQUIPMENT_PATH = '/settings/gyms/add-equipment';

type Problem = { field: 'name' | null; message: string } | null;

/**
 * Saving the add draft, shared by screen 1 and screen 2: the live gym count and first-pull
 * mark (for the default switch and the limit), and save(), which creates the gym from
 * the draft and resets it, or reports the problem.
 */
export function useAddGymSave() {
  const db = useDb();
  const [problem, setProblem] = useState<Problem>(null);
  const { count, pulled } = useLive(
    () => ({ count: data.listGyms(db).length, pulled: hasPulled(db, 'gyms') }),
    [db],
    ['gyms', 'sync_state'],
  );
  const atLimit = count >= data.MAX_GYMS;
  const isDefault = useAddGymDraft((s) => s.isDefault);
  const shownDefault = isDefault ?? (count === 0 && pulled);

  const save = (onSaved: () => void) => {
    const { name, preset, equipment, reset } = useAddGymDraft.getState();
    if (name.trim().length === 0) {
      setProblem({ field: 'name', message: gymsCopy['gyms.name.error'] });
      return;
    }
    if (atLimit) return;
    try {
      const row = data.createGym(db, { name: name.trim(), preset, equipment, isDefault: shownDefault });
      // Opened from a gym picker: it reopens on the new gym.
      useGymPickerReturn.getState().noteAdded(row.clientId);
    } catch (e) {
      if (e instanceof data.GymLimitError) {
        setProblem({ field: null, message: gymsCopy['gyms.limit'] });
      } else if (e instanceof ApiError && e.kind === 'invalid') {
        const onName = (e.issues ?? []).some((i) => (i as { path?: unknown[] })?.path?.[0] === 'name');
        setProblem({ field: onName ? 'name' : null, message: gymsCopy['gyms.saveFailed'] });
      } else {
        setProblem({ field: null, message: gymsCopy['gyms.saveFailed'] });
      }
      return;
    }
    reset();
    onSaved();
  };
  return { save, problem, setProblem, atLimit, shownDefault };
}

export function AddGymScreen({ embedded }: { embedded: boolean }) {
  const { t } = useTheme();
  const router = useRouter();
  const wide = useIsWide();
  const { name, preset, equipment, setName, setEquipment, setDefault } = useAddGymDraft();
  const { save, problem, setProblem, atLimit, shownDefault } = useAddGymSave();
  const named = name.trim().length > 0;

  const value: EquipmentValue = { preset, equipment };
  const onChange = (v: EquipmentValue) => setEquipment({ preset: v.preset ?? preset, equipment: v.equipment });
  const { choose, sheet } = usePresetSwitch(value, onChange);

  // Leaving the add flow (Back, or another gym picked in the list pane) drops the form.
  useEffect(() => () => useAddGymDraft.getState().reset(), []);

  const done = () => {
    if (router.canGoBack()) router.back();
    else router.replace(GYMS_PATH);
  };
  const notSure = () => {
    onChange(applyPreset(preset));
    useGymsNotice.getState().show({ message: gymsCopy['equip.notSure.body'] });
  };

  const left = (
    <>
      <GymField
        label={gymsCopy['gyms.name.label']}
        placeholder={gymsCopy['gyms.name.placeholder']}
        value={name}
        maxLength={80}
        autoCapitalize="words"
        returnKeyType="done"
        error={problem?.field === 'name' ? problem.message : null}
        onChangeText={(v) => {
          setName(v);
          if (problem?.field === 'name') setProblem(null);
        }}
        onSubmitEditing={() => save(done)}
      />
      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          {gymsCopy['gyms.preset.label']}
        </Text>
        <PresetCards value={preset} onChange={choose} />
      </View>
      <SwitchRow title={gymsCopy['gyms.makeDefault']} on={shownDefault} onChange={setDefault} testID="add-gym-default" />
      {problem && problem.field === null ? (
        <Text accessibilityLiveRegion="polite" style={[caption, styles.problem, { color: t.text }]}>
          {problem.message}
        </Text>
      ) : atLimit ? (
        <Text style={[caption, styles.problem, { color: t.text }]}>{gymsCopy['gyms.limit']}</Text>
      ) : null}
      <Button title={gymsCopy['gyms.save']} onPress={() => save(done)} disabled={!named || atLimit} />
      {wide ? null : (
        <Button variant="secondary" title={gymsCopy['gyms.checkEquipment']} onPress={() => router.push(ADD_EQUIPMENT_PATH)} />
      )}
    </>
  );

  return (
    <GymFrame
      title={gymsCopy['gyms.add.title']}
      embedded={embedded}
      back
      twoColumn={wide}
      testID="add-gym"
      overlay={
        <>
          {sheet}
          {embedded ? null : <GymsToastView />}
        </>
      }
    >
      <Columns
        wide={wide}
        left={left}
        right={wide ? <EquipmentChecklist value={value} onChange={onChange} onNotSure={notSure} /> : null}
      />
    </GymFrame>
  );
}

const styles = StyleSheet.create({
  problem: { fontFamily: fonts.body600, paddingHorizontal: 6 },
});
