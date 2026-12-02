import { create } from 'zustand';
import type { EquipmentProfileValue, GymPlates, PresetId } from '@nokaru/shared';

export interface EquipmentDraft {
  /** The gym being edited; null when no edit is open. */
  clientId: string | null;
  preset: PresetId | null;
  equipment: EquipmentProfileValue;
  /** The gym's plates being edited (1.5; only shown and saved with app-config `gymPlates`). */
  plates: GymPlates | null;
  start: (clientId: string, v: { preset: PresetId | null; equipment: EquipmentProfileValue; plates?: GymPlates | null }) => void;
  set: (v: { preset: PresetId | null; equipment: EquipmentProfileValue }) => void;
  setPlates: (plates: GymPlates | null) => void;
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
  plates: null,
  start: (clientId, v) =>
    set({
      clientId,
      preset: v.preset,
      equipment: JSON.parse(JSON.stringify(v.equipment)) as EquipmentProfileValue,
      plates: v.plates ? (JSON.parse(JSON.stringify(v.plates)) as GymPlates) : null,
    }),
  set: (v) => set({ preset: v.preset, equipment: v.equipment }),
  setPlates: (plates) => set({ plates }),
  reset: () => set({ clientId: null, preset: null, equipment: {}, plates: null }),
}));
