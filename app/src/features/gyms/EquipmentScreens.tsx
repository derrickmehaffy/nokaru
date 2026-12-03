/**
 * The two screens around the equipment editor (brief §1.3 screen 2, §2, §5):
 *  - GymEquipmentScreen: an existing gym's equipment. The preset cards, then the
 *    checklist; at 600 dp and up, a live "What you'll do here" beside them. Save writes
 *    one local update (row plus outbox op), never awaiting the network;
 *  - AddEquipmentScreen: Add a gym's optional "Check equipment" step on the cover screen.
 *    Its Save creates the gym, with the edited equipment, in one create.
 * With app-config `gymPlates` (1.5), the existing gym's screen also edits its plates: the
 * "Plate-loaded" switches and sled weights, and "Plates you have" (PlatesEditor). Save writes them
 * in the same update as the equipment (`plates`, or null once nothing is left); a family dropped
 * from the equipment drops its machine. Without the flag nothing about plates shows or is written.
 * "I'm not sure what's here" keeps the preset as it is and closes, with equip.notSure.body.
 * On an existing gym it is offered only while nothing has been edited (so it never
 * silently drops an edit).
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { useRouter } from 'expo-router';
import type { View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import type { SlotId } from '@/features/gym/library';
import { useLive } from '@/data/live';
import { useAddGymDraft } from '@/state/addGymDraft';
import { useEquipmentDraft } from '@/state/equipmentDraft';
import { useProfile } from '@/state/profile';
import { useIsWide } from '@/ui/layout';
import { useAddGymSave } from './AddGymScreen';
import { gymsCopy } from './copy';
import { findGym, updateGym } from './data';
import { applyPreset } from './equipment';
import { EquipmentEditor, usePresetSwitch, type EquipmentValue } from './EquipmentEditor';
import { GymsToastView } from './GymsList';
import { useGymsNotice } from './notice';
import { gymPlatesOf } from '@/features/gym/plates';
import { markCheckSled, platesToSave, samePlates, sledsChanged, switchedUnitWithSleds, takeCheckSled, unitOfProfile } from './plates';
import { CheckSledNote, PlateSizesSheet, type PlatesEdit } from './PlatesEditor';
import { PlanPreview, SlotOptionsSheet } from './PlanPreview';
import { canonicalEqual } from './summary';
import { SaveFailed } from './editors/shared';
import { Columns, GymFrame } from './ui';

const GYMS_PATH = '/settings/gyms';

const noticeNotSure = () => useGymsNotice.getState().show({ message: gymsCopy['equip.notSure.body'] });

export function GymEquipmentScreen({ clientId, embedded }: { clientId: string | null; embedded: boolean }) {
  const db = useDb();
  const router = useRouter();
  const wide = useIsWide();
  const gym = useLive(() => findGym(db, clientId), [db, clientId], ['gyms']);
  const draft = useEquipmentDraft();
  const [failed, setFailed] = useState(false);
  const [slot, setSlot] = useState<SlotId | null>(null);
  const platesOn = useAppConfig((s) => s.gymPlates);
  const profileUnits = useProfile((s) => s.profile?.units);
  const [sizesOpen, setSizesOpen] = useState(false);
  const sizesRow = useRef<ComponentRef<typeof View>>(null);
  // "Check your sled weights": owed after a unit switch was saved; shown on this open only (taken
  // from the kv on view), and hidden once a sled weight is edited.
  const [checkSled, setCheckSled] = useState(false);
  const gymId = gym?.clientId ?? null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once per open from the device-only kv
    if (platesOn && gymId && takeCheckSled(gymId)) setCheckSled(true);
  }, [platesOn, gymId]);

  // Start the edit from the stored profile once per gym; leaving the editor drops it.
  const ready = gym !== null && draft.clientId === gym.clientId;
  useEffect(() => {
    if (gym && useEquipmentDraft.getState().clientId !== gym.clientId) {
      useEquipmentDraft.getState().start(gym.clientId, { preset: gym.preset, equipment: gym.equipment, plates: gymPlatesOf(gym) });
    }
  }, [gym]);
  useEffect(() => () => useEquipmentDraft.getState().reset(), []);

  const value: EquipmentValue = { preset: draft.preset, equipment: draft.equipment };
  const { choose, sheet } = usePresetSwitch(value, draft.set);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace(gym ? `${GYMS_PATH}/${gym.clientId}` : GYMS_PATH);
  };
  const platesEdit: PlatesEdit | undefined = platesOn
    ? {
        value: draft.plates,
        onChange: (next) => {
          if (sledsChanged(draft.plates, next)) setCheckSled(false);
          draft.setPlates(next);
        },
        defaultUnit: unitOfProfile(profileUnits),
        onOpenSizes: () => setSizesOpen(true),
      }
    : undefined;
  const equipmentChanged = gym !== null && (gym.preset !== value.preset || !canonicalEqual(gym.equipment, value.equipment));
  // Plates only with the flag: what Save would write against what the row holds.
  const stored = gym ? gymPlatesOf(gym) : null;
  const nextPlates = platesOn && gym ? platesToSave(draft.plates, value.equipment) : stored;
  const platesChanged = platesOn && gym !== null && !samePlates(nextPlates, stored);
  const changed = equipmentChanged || platesChanged;
  const save = () => {
    if (!gym) return;
    if (changed) {
      try {
        updateGym(db, gym.clientId, {
          preset: value.preset,
          equipment: value.equipment,
          ...(platesChanged ? { plates: nextPlates } : {}),
        });
        if (platesChanged && switchedUnitWithSleds(stored, nextPlates)) markCheckSled(gym.clientId);
      } catch {
        setFailed(true);
        return;
      }
    }
    close();
  };
  const notSure = () => {
    noticeNotSure();
    close();
  };

  return (
    <GymFrame
      title={gymsCopy['equip.title']}
      embedded={embedded}
      back
      twoColumn={wide}
      testID={gym ? `gym-equipment-${gym.clientId}` : undefined}
      overlay={
        <>
          {sheet}
          {platesEdit ? <PlateSizesSheet open={sizesOpen} onClose={() => setSizesOpen(false)} edit={platesEdit} returnFocusRef={sizesRow} /> : null}
          <SlotOptionsSheet slot={slot} equipment={value.equipment} onClose={() => setSlot(null)} />
          {embedded ? null : <GymsToastView />}
        </>
      }
    >
      {ready ? (
        <Columns
          wide={wide}
          left={
            <>
              {platesEdit && checkSled ? <CheckSledNote /> : null}
              {/* "I'm not sure" keeps the gym as it is, so it's offered only before any edit. */}
              <EquipmentEditor
                value={value}
                onChange={draft.set}
                onChoosePreset={choose}
                onNotSure={changed ? undefined : notSure}
                presets
                plates={platesEdit}
                platesRowRef={sizesRow}
              />
              {failed ? <SaveFailed /> : null}
              <Button title={gymsCopy['gyms.save']} onPress={save} />
            </>
          }
          right={wide ? <PlanPreview equipment={value.equipment} onSlot={setSlot} /> : null}
        />
      ) : null}
    </GymFrame>
  );
}

/** Add a gym, screen 2 (cover screen): the checklist for the gym being added; Save creates it. */
export function AddEquipmentScreen({ embedded }: { embedded: boolean }) {
  const router = useRouter();
  const { name, preset, equipment, setEquipment, setPreset } = useAddGymDraft();
  const value: EquipmentValue = { preset, equipment };
  const onChange = (v: EquipmentValue) => setEquipment({ preset: v.preset ?? preset, equipment: v.equipment });
  const { choose, sheet } = usePresetSwitch(value, onChange);
  const { save, problem, atLimit } = useAddGymSave();
  const named = name.trim().length > 0;

  const back = () => (router.canGoBack() ? router.back() : router.replace(`${GYMS_PATH}/add`));
  const notSure = () => {
    setPreset(applyPreset(preset).preset);
    noticeNotSure();
    back();
  };
  const done = () => {
    // Back past screen 1 to wherever the add flow started.
    if (router.canDismiss()) router.dismiss(2);
    else router.replace(GYMS_PATH);
  };

  return (
    <GymFrame
      title={gymsCopy['equip.title']}
      embedded={embedded}
      back
      testID="add-gym-equipment"
      overlay={
        <>
          {sheet}
          {embedded ? null : <GymsToastView />}
        </>
      }
    >
      <EquipmentEditor value={value} onChange={onChange} onChoosePreset={choose} onNotSure={notSure} presets />
      {problem ? <SaveFailed message={problem.message} /> : !named ? <SaveFailed message={gymsCopy['gyms.name.error']} /> : null}
      <Button title={gymsCopy['gyms.save']} onPress={() => save(done)} disabled={!named || atLimit} />
    </GymFrame>
  );
}
