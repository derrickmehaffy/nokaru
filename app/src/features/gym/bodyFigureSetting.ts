/**
 * Settings › Gym › Body figure: which body the session review's muscle figure draws, male or female
 * (suggested-libraries.md, "Decided"). A display preference only (Security, #574): one kv-store
 * value on this device, never synced, never an outbox op, never on the connector, and never read
 * from or written to the profile's formula basis.
 *
 * - **Default male:** the library's own default, and its complete drawing (the female back view
 *   misses an ankle path upstream, #104). One tap changes it.
 * - **Kept on sign-out,** like the other gym display preferences (onePage.ts, warmupSetting.ts): it
 *   isn't account data, so clearGymAccountState leaves it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export type BodyFigureBody = 'male' | 'female';

export const BODY_FIGURE_KEY = 'gym.bodyFigure';
export const DEFAULT_BODY_FIGURE: BodyFigureBody = 'male';

function read(): BodyFigureBody {
  try {
    const v = Storage.getItemSync(BODY_FIGURE_KEY);
    return v === 'male' || v === 'female' ? v : DEFAULT_BODY_FIGURE;
  } catch {
    return DEFAULT_BODY_FIGURE;
  }
}

// Read once at start-up; the choice then updates the store and storage together.
const useStore = create<{ body: BodyFigureBody }>()(() => ({ body: read() }));

export function setBodyFigure(body: BodyFigureBody): void {
  try {
    Storage.setItemSync(BODY_FIGURE_KEY, body);
  } catch {
    // A storage failure only loses the preference; the figure still follows the choice this run.
  }
  useStore.setState({ body });
}

/** Tests: re-read the value from storage. */
export function resetBodyFigureCache(): void {
  useStore.setState({ body: read() });
}

export function useBodyFigure(): BodyFigureBody {
  return useStore((s) => s.body);
}
