/**
 * The bands tip (brief §3.4): one gentle, dismissible line on a bodyweight-only gym's
 * detail, "A cheap band set covers the 3 skipped lifts." Dismissal is device-only (brief
 * §7): a kv-store JSON list of gym clientIds, never a gym field, never an outbox op.
 */
import Storage from 'expo-sqlite/kv-store';

import { previewFor } from './preview';
import type { EquipmentProfileValue } from './schema';

export const BANDS_TIP_KEY = 'gym.bandsTipDismissed';

function read(): string[] {
  try {
    const raw = Storage.getItemSync(BANDS_TIP_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function isBandsTipDismissed(clientId: string): boolean {
  return read().includes(clientId);
}

export function dismissBandsTip(clientId: string): void {
  const list = read();
  if (list.includes(clientId)) return;
  Storage.setItemSync(BANDS_TIP_KEY, JSON.stringify([...list, clientId]));
}

/**
 * Whether the tip fits this profile: its copy promises exactly 3 skipped lifts that bands
 * cover, so it shows only when 3 slots are skipped and adding bands makes all 6 possible
 * (the bodyweight-only case).
 */
export function bandsTipApplies(equipment: EquipmentProfileValue): boolean {
  if (equipment.bands) return false;
  if (previewFor(equipment).possible !== 3) return false;
  return previewFor({ ...equipment, bands: {} }).possible === 6;
}
