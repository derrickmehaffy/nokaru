import { create } from 'zustand';
import type { EquipmentProfileValue, PresetId } from '@nokaru/shared';

export interface EquipmentDraft {
  /** The gym being edited; null when no edit is open. */
  clientId: string | null;
  preset: PresetId | null;
  equipment: EquipmentProfileValue;
  start: (clientId: string, v: { preset: PresetId | null; equipment: EquipmentProfileValue }) => void;
  set: (v: { preset: PresetId | null; equipment: EquipmentProfileValue }) => void;
  reset: () => void;
}

/**
 * An existing gym's equipment while its editor is open (brief §2, §5). A store rather
 * than component state, so the edit survives unfolding mid-edit; in memory only, and
 * dropped when the editor closes. Nothing is written until Save.
 */
export const useEquipmentDraft = create<EquipmentDraft>()((set) => ({
  clientId: null,
  preset: null,
  equipment: {},
  start: (clientId, v) => set({ clientId, preset: v.preset, equipment: JSON.parse(JSON.stringify(v.equipment)) as EquipmentProfileValue }),
  set: (v) => set({ preset: v.preset, equipment: v.equipment }),
  reset: () => set({ clientId: null, preset: null, equipment: {} }),
}));
