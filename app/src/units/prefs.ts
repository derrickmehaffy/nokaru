/**
 * The user's unit preferences for display (units/display.ts): the system from the profile's `units`
 * (imperial unless set), and "Show both", kept on this phone until Server's preferences contract
 * carries it (then it comes from the profile and this store goes). Off by default, so nothing on
 * screen changes until it's turned on (App 2's Settings › Appearance & units row).
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { useProfile } from '@/state/profile';
import type { UnitPrefs } from './display';

export const SHOW_BOTH_KEY = 'units.showBoth';

function read(): boolean {
  try {
    return Storage.getItemSync(SHOW_BOTH_KEY) === '1';
  } catch {
    return false;
  }
}

const useShowBoth = create<{ on: boolean }>()(() => ({ on: read() }));

/** Show both on or off (the Settings row); kept on this phone. */
export function setShowBoth(on: boolean): void {
  try {
    Storage.setItemSync(SHOW_BOTH_KEY, on ? '1' : '0');
  } catch {
    // A storage failure only loses the preference; this run still follows the switch.
  }
  useShowBoth.setState({ on });
}

/** Tests: re-read the stored value. */
export function resetShowBothCache(): void {
  useShowBoth.setState({ on: read() });
}

/** The preferences now, outside React (a notification's text, a share). */
export function unitPrefsNow(): UnitPrefs {
  return { system: useProfile.getState().profile?.units ?? 'imperial', showBoth: useShowBoth.getState().on };
}

/** The preferences, re-rendering when the profile's units or Show both change. */
export function useUnitPrefs(): UnitPrefs {
  const system = useProfile((s) => s.profile?.units) ?? 'imperial';
  const showBoth = useShowBoth((s) => s.on);
  return { system, showBoth };
}
