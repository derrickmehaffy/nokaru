import { create } from 'zustand';
import { PRESETS, type EquipmentProfileValue, type PresetId } from '@nokaru/shared';

export interface AddGymDraft {
  name: string;
  /** The preset card chosen; with a customised checklist, the one it started from. */
  preset: PresetId;
  /** The checklist (brief §1.3 screen 2): the preset's profile until the user edits it. */
  equipment: EquipmentProfileValue;
  /** The default switch as the user set it; null while untouched (the screen shows the automatic value). */
  isDefault: boolean | null;
  setName: (name: string) => void;
  /** A preset card: replaces the checklist with the preset's profile. */
  setPreset: (preset: PresetId) => void;
  /** A checklist edit (the preset follows when the ticks match one exactly). */
  setEquipment: (v: { preset: PresetId; equipment: EquipmentProfileValue }) => void;
  setDefault: (on: boolean) => void;
  reset: () => void;
}

const presetCopy = (id: PresetId) => JSON.parse(JSON.stringify(PRESETS[id])) as EquipmentProfileValue;
const empty = () => ({ name: '', preset: 'big-box' as PresetId, equipment: presetCopy('big-box'), isDefault: null });

/**
 * The Add a gym form (brief §1.3), screen 1 and the optional equipment step. A store
 * rather than component state so it survives unfolding mid-edit and is shared by both
 * screens. In memory only: a half-typed gym name isn't worth keeping across an app
 * kill. Reset on Save and when the add flow is left.
 */
export const useAddGymDraft = create<AddGymDraft>()((set) => ({
  ...empty(),
  setName: (name) => set({ name }),
  setPreset: (preset) => set({ preset, equipment: presetCopy(preset) }),
  setEquipment: ({ preset, equipment }) => set({ preset, equipment }),
  setDefault: (isDefault) => set({ isDefault }),
  reset: () => set(empty()),
}));
