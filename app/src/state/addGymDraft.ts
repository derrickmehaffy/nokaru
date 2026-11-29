import { create } from 'zustand';
import type { PresetId } from '@nokaru/shared';

export interface AddGymDraft {
  name: string;
  preset: PresetId;
  /** The default switch as the user set it; null while untouched (the screen shows the automatic value). */
  isDefault: boolean | null;
  setName: (name: string) => void;
  setPreset: (preset: PresetId) => void;
  setDefault: (on: boolean) => void;
  reset: () => void;
}

const empty = { name: '', preset: 'big-box' as PresetId, isDefault: null };

/**
 * The Add a gym form (brief §1.3). A store rather than component state so it survives
 * unfolding mid-edit and is shared with the optional equipment step (task E2). In memory
 * only: a half-typed gym name isn't worth keeping across an app kill. Reset on Save and
 * when the add flow is left.
 */
export const useAddGymDraft = create<AddGymDraft>()((set) => ({
  ...empty,
  setName: (name) => set({ name }),
  setPreset: (preset) => set({ preset }),
  setDefault: (isDefault) => set({ isDefault }),
  reset: () => set({ ...empty }),
}));
