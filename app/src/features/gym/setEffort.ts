/**
 * Optional effort per set and set tags (#950; PM 2026-12-19): one tap after a working set is ticked
 * (Easy · OK · Hard) and, from the set's own sheet, a drop set or a set to failure. Off by default:
 * only while the server stores them (app-config `setEffort`) and the user turned on "Rate each set".
 * Never a required tap. A hard (or to-failure) last working set holds the next weight (the shared
 * hint); effort never speeds progression, and a set without one follows today's rule.
 */
import { SET_EFFORTS, SET_TAGS, type SetEffort, type SetTag } from '@nokaru/shared';

import { serverHasSetEffort } from '@/features/appConfig/appConfig';

import { rateSetsOn } from './rateSets';

import type { DraftSet } from './draft';

// The values are the shared contract's (gym.md "Set effort and tags", #1027)
export { SET_EFFORTS, SET_TAGS, type SetEffort, type SetTag };

/** The chips' words, and their spoken forms. */
export const effortCopy = {
  label: { easy: 'Easy', ok: 'OK', hard: 'Hard' } as Record<SetEffort, string>,
  group: (set: string) => `How ${set} felt`,
  tag: { drop: 'Drop set', failure: 'To failure' } as Record<SetTag, string>,
  /** In the review and history: "· hard", "· drop". */
  short: { easy: 'easy', ok: 'ok', hard: 'hard', drop: 'drop', failure: 'to failure' } as Record<SetEffort | SetTag, string>,
} as const;

/**
 * Whether to offer the chips and tags now: the server stores them (app-config `setEffort`) and the
 * user turned on "Rate each set" (the synced `rateSets`).
 */
export const setEffortOn = (): boolean => serverHasSetEffort() && rateSetsOn();

/** The row that offers the chips: the lift's last ticked working set (by when it was ticked), or -1. */
export function effortRow(sets: readonly DraftSet[]): number {
  let best = -1;
  let at = -Infinity;
  sets.forEach((s, i) => {
    if (s.warmup || !s.done) return;
    const t = s.doneAt ?? 0;
    if (t >= at) {
      at = t;
      best = i;
    }
  });
  return best;
}

/** The set's effort set (or, with the same one again, cleared). Only a done working set takes one. */
export function withSetEffort(sets: readonly DraftSet[], row: number, effort: SetEffort): DraftSet[] {
  return sets.map((s, i) => {
    if (i !== row || s.warmup || !s.done) return s;
    if (s.effort === effort) {
      const { effort: _cleared, ...rest } = s;
      return rest;
    }
    return { ...s, effort };
  });
}

/** The set's tag set (or, with the same one again, cleared). Never on a warm-up. */
export function withSetTag(sets: readonly DraftSet[], row: number, tag: SetTag): DraftSet[] {
  return sets.map((s, i) => {
    if (i !== row || s.warmup) return s;
    if (s.tag === tag) {
      const { tag: _cleared, ...rest } = s;
      return rest;
    }
    return { ...s, tag };
  });
}
