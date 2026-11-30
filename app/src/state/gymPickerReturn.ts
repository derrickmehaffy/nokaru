import { create } from 'zustand';

/** Which gym picker sent the user to Add a gym: the Move card's, or the open session's. */
export type PickerHost = 'move' | 'session';

export interface GymPickerReturn {
  /** The picker waiting for the add flow to come back, or null. */
  host: PickerHost | null;
  /** The gym the add flow saved (its clientId), or null while none was saved. */
  added: string | null;
  start: (host: PickerHost) => void;
  /** Add a gym saved a gym: noted only while a picker is waiting. */
  noteAdded: (clientId: string) => void;
  clear: () => void;
}

/**
 * "+ Add a gym" from the picker returns to the picker with the new gym selected (brief
 * §3.1, §6.4). In memory only: the picker notes that it is waiting, Add a gym notes what
 * it saved, and the waiting host reopens its picker when it is focused again.
 */
export const useGymPickerReturn = create<GymPickerReturn>()((set, get) => ({
  host: null,
  added: null,
  start: (host) => set({ host, added: null }),
  noteAdded: (clientId) => {
    if (get().host) set({ added: clientId });
  },
  clear: () => set({ host: null, added: null }),
}));
