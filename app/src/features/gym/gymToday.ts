/**
 * Which gym today (brief §3.1, §6.2, §7). The pre-selection is, in order:
 *  1. an active trip ("Until {date}"), while its gym is live;
 *  2. the default gym (effectiveDefault: the latest updatedAt if a sync race left two);
 *  3. the most recently used gym;
 *  4. none ("No gym set").
 * A "This session" pick (state/gymChoice) beats all of it, for its own day, until the
 * session starts.
 *
 * The trip is device-only (brief §7): one kv-store JSON value under TRIP_KEY, never a gym
 * field, never an outbox op. Deleting its gym clears it (gyms/data deleteGym), and a
 * wipe of the account's data clears it (accountState). Dates are the profile's
 * YYYY-MM-DD days (profileDate.ts); "until" is inclusive.
 */
import Storage from 'expo-sqlite/kv-store';

import type { Db } from '@/data/db';
import { applyPendingRekeys, pendingRekeys } from '@/data/rekeyMap';
import { effectiveDefault, lastUsedAt, listGyms } from '@/features/gyms/data';
import type { GymRow } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { rekeyDraftGym } from './draft';

export interface Trip {
  gymClientId: string;
  /** Inclusive: the trip is active on this date and ends the day after. */
  until: string;
}

export const TRIP_KEY = 'gym.trip';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The stored trip, or null (none, or a value that isn't a trip). */
export function loadTrip(): Trip | null {
  try {
    const raw = Storage.getItemSync(TRIP_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw) as Partial<Trip> | null;
    if (!t || typeof t.gymClientId !== 'string' || !t.gymClientId || typeof t.until !== 'string' || !DATE.test(t.until)) {
      return null;
    }
    return { gymClientId: t.gymClientId, until: t.until };
  } catch {
    return null;
  }
}

/** Stores the trip (null ends it). Device storage only: nothing is synced. */
export function saveTrip(t: Trip | null): void {
  try {
    if (t) Storage.setItemSync(TRIP_KEY, JSON.stringify({ gymClientId: t.gymClientId, until: t.until }));
    else Storage.removeItemSync(TRIP_KEY);
  } catch {
    // A storage failure only loses the trip; the pre-selection falls back to the default.
  }
}

/** The trip while `today` is on or before its until date, else null. */
export function activeTrip(t: Trip | null, today: string): Trip | null {
  return t && today <= t.until ? t : null;
}

/** "Until" defaults to 7 calendar days from today (pure date arithmetic, no zone). */
export function defaultTripUntil(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 7));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/**
 * The pre-selected gym among the live `gyms`: active trip, default, most recently used
 * (`lastUsedAt`: gym clientId → latest startedAt), else null. A trip naming a gym that
 * isn't live is ignored.
 */
export function preselectGym(a: {
  gyms: GymRow[];
  trip: Trip | null;
  today: string;
  lastUsedAt: Record<string, string>;
}): GymRow | null {
  const live = a.gyms.filter((g) => !g.deletedAt);
  const trip = activeTrip(a.trip, a.today);
  const onTrip = trip ? live.find((g) => g.clientId === trip.gymClientId) : undefined;
  if (onTrip) return onTrip;
  const def = effectiveDefault(live);
  if (def) return def;
  let recent: GymRow | null = null;
  for (const g of live) {
    const at = a.lastUsedAt[g.clientId];
    if (at && (!recent || at > a.lastUsedAt[recent.clientId])) recent = g;
  }
  return recent;
}

/** A choice made in the gym picker: a gym (null: "No gym set"), and with `until` a trip to it. */
export interface GymPick {
  gymClientId: string | null;
  until?: string;
}

/**
 * The picker's choice for the next session (the Move card). "Until {date}" stores the
 * trip and drops any "This session" pick, so the trip is what applies; anything else is
 * a "This session" pick for today.
 */
export function pickForNextSession(p: GymPick, today: string): void {
  if (p.gymClientId && p.until) {
    saveTrip({ gymClientId: p.gymClientId, until: p.until });
    useGymChoice.getState().clear();
  } else {
    useGymChoice.getState().set(p.gymClientId, today);
  }
}

/** The active trip and its live gym, for the Move card's trip line; null without one. */
export function tripToday(gyms: GymRow[], today: string): { trip: Trip; gym: GymRow } | null {
  const trip = activeTrip(loadTrip(), today);
  const gym = trip ? gyms.find((g) => g.clientId === trip.gymClientId && !g.deletedAt) : undefined;
  return trip && gym ? { trip, gym } : null;
}

/**
 * A foreign 409 re-keyed gym `from` to `to` (registered with sync's onRekey by
 * features/gyms/syncHooks): the device-only state that names it follows, in the same
 * flow. That is the open gym-day draft, the trip and the "This session" pick.
 */
export function followGymRekey(from: string, to: string): void {
  rekeyDraftGym(from, to);
  const trip = loadTrip();
  if (trip?.gymClientId === from) saveTrip({ ...trip, gymClientId: to });
  const choice = useGymChoice.getState();
  if (choice.gymClientId === from && choice.forDate) choice.set(to, choice.forDate);
}

/**
 * A gym re-keyed after a foreign 409 whose follow-up (followGymRekey) didn't complete, e.g.
 * the app was killed right after the re-key committed: the draft, the trip and the pick are
 * moved now, from the durable rekey_map entry. Returns whether anything was pending.
 *
 * It writes kv and the pick store, so it never runs during a render: the root layout runs
 * it before the tree renders, and the Move card and the gym day run it in an effect as a
 * fallback (a hook that failed in this process leaves its entry for the next pass).
 */
export function catchUpGymRekeys(db: Db): boolean {
  let pending: boolean;
  try {
    pending = pendingRekeys(db).some((p) => p.entity === 'gyms');
  } catch {
    return false; // no table yet (before migrations)
  }
  if (pending) applyPendingRekeys(db, 'gyms');
  return pending;
}

/**
 * The gym a session started now would be at: today's "This session" pick when there is
 * one (null for "No gym set"; a pick of a gym that's gone falls back), else the
 * pre-selection. Re-read on every call, so a pulled default from another device counts.
 */
export function gymForSession(db: Db, today: string): GymRow | null {
  const gyms = listGyms(db);
  const choice = useGymChoice.getState();
  if (choice.gymClientId !== undefined && choice.forDate === today) {
    if (choice.gymClientId === null) return null;
    const picked = gyms.find((g) => g.clientId === choice.gymClientId);
    if (picked) return picked;
  }
  return preselectGym({ gyms, trip: loadTrip(), today, lastUsedAt: lastUsedAt(db) });
}
