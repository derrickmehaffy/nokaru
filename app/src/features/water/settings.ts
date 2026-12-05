/**
 * The water goal and "My containers": device settings (kv-store). The goal also lives on the
 * profile (`waterGoalMl`, server #286) so it follows the owner across devices: the profile's wins
 * when set; without it (an older server, or never set) the device value is used. Containers stay
 * on the device. Amounts are kept in ml; the screens show them in the profile's unit.
 * Seeded on first use for the profile's unit: Glass 8 oz and Bottle 16.9 oz (250 and 500 ml), and a
 * goal of 64 fl oz (about 1.9 L). Everything is editable; there's no medical advice in it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { newClientId } from '@/data/ids';
import { useProfile } from '@/state/profile';
import { queueProfilePatch } from '@/state/profilePatch';
import { roundMl, toMl, type WaterUnit } from './units';

export const WATER_SETTINGS_KEY = 'water.settings';
export const MAX_CONTAINERS = 6;
/** Quick-add buttons on Today: the first ones, in the user's order. */
export const QUICK_ADD_COUNT = 3;
export const MAX_NAME = 24;
/** The profile's bounds for `waterGoalMl` (shared ProfileInput): a goal outside them is refused. */
export const MIN_GOAL_ML = 500;
export const MAX_GOAL_ML = 6000;

export interface Container {
  id: string;
  name: string;
  ml: number;
}

export interface WaterSettings {
  goalMl: number;
  containers: Container[];
}

export function defaults(unit: WaterUnit): WaterSettings {
  return unit === 'ml'
    ? {
        goalMl: 1900,
        containers: [
          { id: 'glass', name: 'Glass', ml: 250 },
          { id: 'bottle', name: 'Bottle', ml: 500 },
        ],
      }
    : {
        goalMl: toMl(64, 'oz'),
        containers: [
          { id: 'glass', name: 'Glass', ml: toMl(8, 'oz') },
          { id: 'bottle', name: 'Bottle', ml: toMl(16.9, 'oz') },
        ],
      };
}

const valid = (v: unknown): v is WaterSettings => {
  const s = v as WaterSettings;
  return (
    !!s &&
    typeof s.goalMl === 'number' &&
    s.goalMl > 0 &&
    Array.isArray(s.containers) &&
    s.containers.length <= MAX_CONTAINERS &&
    s.containers.every((c) => typeof c.id === 'string' && typeof c.name === 'string' && typeof c.ml === 'number' && c.ml > 0)
  );
};

function read(): WaterSettings | null {
  try {
    const raw = Storage.getItemSync(WATER_SETTINGS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}

const useStore = create<{ saved: WaterSettings | null }>()(() => ({ saved: read() }));

function save(next: WaterSettings): void {
  try {
    Storage.setItemSync(WATER_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // A storage failure only loses the edit after a restart; this run follows it.
  }
  useStore.setState({ saved: next });
}

/** The profile's goal when the server has one (a number in range), else null. */
const profileGoal = (g: unknown): number | null =>
  typeof g === 'number' && Number.isFinite(g) && g >= MIN_GOAL_ML && g <= MAX_GOAL_ML ? g : null;

const withGoal = (s: WaterSettings, goal: number | null): WaterSettings => (goal == null || goal === s.goalMl ? s : { ...s, goalMl: goal });

/** The settings (or the defaults for `unit`), with the profile's goal when it has one. */
export function useWaterSettings(unit: WaterUnit): WaterSettings {
  const saved = useStore((s) => s.saved) ?? defaults(unit);
  const goal = profileGoal(useProfile((s) => (s.profile as { waterGoalMl?: unknown } | null)?.waterGoalMl));
  return withGoal(saved, goal);
}

export function getWaterSettings(unit: WaterUnit): WaterSettings {
  const goal = profileGoal((useProfile.getState().profile as { waterGoalMl?: unknown } | null)?.waterGoalMl);
  return withGoal(useStore.getState().saved ?? defaults(unit), goal);
}

const cleanName = (name: string) => name.trim().slice(0, MAX_NAME);

/**
 * The goal, in ml (from what was typed in `unit`). Refused (false) outside 500–6,000 ml (the
 * profile's bounds). Saved on the device and queued on the profile (whole ml), which syncs it to
 * the owner's other devices; an older server ignores the field and the device value stands.
 */
export function setGoal(unit: WaterUnit, amount: number): boolean {
  const ml = toMl(amount, unit);
  if (!Number.isFinite(ml) || ml < MIN_GOAL_ML || ml > MAX_GOAL_ML) return false;
  save({ ...getWaterSettings(unit), goalMl: ml });
  if (useProfile.getState().profile) {
    try {
      queueProfilePatch({ waterGoalMl: Math.round(ml) });
    } catch (e) {
      // Couldn't persist the patch: the device keeps the goal; another device won't see it yet
      console.warn('water: could not queue the goal on the profile', e);
    }
  }
  return true;
}

export type ContainerError = 'name' | 'amount' | 'full';

/** Adds a container at the end. */
export function addContainer(unit: WaterUnit, name: string, amount: number): ContainerError | null {
  const s = getWaterSettings(unit);
  if (s.containers.length >= MAX_CONTAINERS) return 'full';
  const n = cleanName(name);
  if (!n) return 'name';
  const ml = toMl(amount, unit);
  if (!Number.isFinite(ml) || ml <= 0 || ml > 5000) return 'amount';
  save({ ...s, containers: [...s.containers, { id: newClientId(), name: n, ml }] });
  return null;
}

/** Renames and/or resizes a container. */
export function editContainer(unit: WaterUnit, id: string, name: string, amount: number): ContainerError | null {
  const s = getWaterSettings(unit);
  const n = cleanName(name);
  if (!n) return 'name';
  const ml = toMl(amount, unit);
  if (!Number.isFinite(ml) || ml <= 0 || ml > 5000) return 'amount';
  save({ ...s, containers: s.containers.map((c) => (c.id === id ? { ...c, name: n, ml } : c)) });
  return null;
}

export function removeContainer(unit: WaterUnit, id: string): void {
  const s = getWaterSettings(unit);
  save({ ...s, containers: s.containers.filter((c) => c.id !== id) });
}

/** Moves a container one place up (-1) or down (+1). */
export function moveContainer(unit: WaterUnit, id: string, by: -1 | 1): void {
  const s = getWaterSettings(unit);
  const i = s.containers.findIndex((c) => c.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= s.containers.length) return;
  const list = [...s.containers];
  [list[i], list[j]] = [list[j], list[i]];
  save({ ...s, containers: list });
}

/** Half a container, to one decimal of ml (a long press: "half the bottle"). */
export const halfOf = (ml: number): number => roundMl(ml / 2);

/** Tests: drop the saved settings (back to the defaults) and re-read. */
export function resetWaterSettingsForTests(): void {
  try {
    Storage.removeItemSync(WATER_SETTINGS_KEY);
  } catch {
    // nothing saved
  }
  useStore.setState({ saved: read() });
}
