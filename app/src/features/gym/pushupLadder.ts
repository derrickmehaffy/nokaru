/**
 * The incline push-up ladder (gym-extras.md §2): six surfaces from the wall to the floor, for the
 * desk break's push-ups on any day.
 *
 * - Order: wall → kitchen counter → desk → a sturdy bench braced against a wall (never a chair on
 *   wheels) → knees → floor. Higher hands make it easier; the bench keeps the straight-body pattern,
 *   so it comes before the knees.
 * - The rule is the plan's own (progression.double-12): every set to 12 with 2–3 left moves up a
 *   rung next time; under 8 on a set moves back one, as backOff does; anything else stays.
 * - The rung is kept on the phone (kv), like the other gym settings here. It goes with the account
 *   when a **different** account signs in on this phone (the account guard runs accountState's
 *   clearGymAccountState, as for readiness); signing out and back in to the same account keeps it
 *   (QA 1 on #689).
 * - With app-config `pushupRung: true` the server's profile holds it too, and kv is its offline
 *   cache: rungSync.ts. Nothing is logged.
 */
import Storage from 'expo-sqlite/kv-store';
import { PUSHUP_RUNGS, PushupRungSchema, type PushupRung } from '@nokaru/shared';

import { copy, type CopyKey } from './copy';

export const PUSHUP_RUNG_KEY = 'gym.pushupRung';

/** The six surfaces, easiest first: the shared list the server checks `pushupRung` against (#704). */
export const RUNG_IDS = PUSHUP_RUNGS;
export type RungId = PushupRung;

export interface Rung {
  id: RungId;
  /** "Counter push-up" */
  name: string;
  /** Where the hands (or knees) go, in words: the move's cue. */
  where: string;
  /** For "Next time: try the desk". */
  next: string;
}

const text = (id: RungId, part: 'name' | 'where' | 'next') => copy[`break.ladder.${id}.${part}` as CopyKey];

export const RUNGS: readonly Rung[] = RUNG_IDS.map((id) => ({ id, name: text(id, 'name'), where: text(id, 'where'), next: text(id, 'next') }));

/** One of the six rung ids (anything else, from kv or the server, isn't a rung). */
export const isRung = (v: unknown): v is RungId => PushupRungSchema.safeParse(v).success;

/** The rung by id; the wall for anything else. */
export function rungAt(id: RungId): Rung {
  return RUNGS.find((r) => r.id === id) ?? RUNGS[0];
}

/** 1-based, for "Step 2 of 6". */
export const rungStep = (id: RungId): number => RUNG_IDS.indexOf(isRung(id) ? id : 'wall') + 1;

/** How the sets went, in the plan's terms. */
export type LadderAnswer = 'up' | 'same' | 'down';

/** The rung for next time. Never past the floor or below the wall. */
export function nextRung(id: RungId, answer: LadderAnswer): RungId {
  const i = RUNG_IDS.indexOf(isRung(id) ? id : 'wall');
  const j = answer === 'up' ? i + 1 : answer === 'down' ? i - 1 : i;
  return RUNG_IDS[Math.min(RUNG_IDS.length - 1, Math.max(0, j))];
}

export function loadRung(): RungId {
  try {
    const v = Storage.getItemSync(PUSHUP_RUNG_KEY);
    return isRung(v) ? v : 'wall';
  } catch {
    return 'wall';
  }
}

export function saveRung(id: RungId): void {
  try {
    Storage.setItemSync(PUSHUP_RUNG_KEY, id);
  } catch {
    // kv unavailable: the rung stays as it was
  }
}
