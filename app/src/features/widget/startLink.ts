/**
 * `nokaru://move?action=start` (the widget's "Start workout"): the Move tab opens, and if a gym
 * session is already in progress (an open draft, the card's Resume), the gym day opens on it.
 * Otherwise Move stays as it is. It never starts or saves a session: Start stays a tap on Move.
 */
import { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';

import type { Db } from '@/data/db';
import { nextSequenceNo } from '@/features/gym/data';
import { isOpenDraft, loadDraft } from '@/features/gym/draft';

import { parseWidgetAction } from './links';

/**
 * Where the start link goes: the gym day only to resume an open draft (the same rule as Move's
 * Resume, isOpenDraft: its sequence number is the next one or later, or for a "Do this again"
 * repeat, which reuses the current highest, at least that), else nowhere (Move as it is).
 */
export function startLinkTarget(draft: { sequenceNo: number; repeatOf?: string } | null, next: number): '/gym/day' | null {
  return isOpenDraft(draft, next) ? '/gym/day' : null;
}

/** Move's handler for `?action=start`, once per link while the tab is focused. */
export function useWidgetStartLink(db: Db, focused: boolean): void {
  const params = useLocalSearchParams();
  const router = useRouter();
  const start = parseWidgetAction(params) === 'start';
  useEffect(() => {
    if (!focused || !start) return;
    // Clear the param: a re-render or a return to the tab never repeats the link. After this commit:
    // on a cold start the navigator may not take params yet inside the first effect.
    // Not cancelled on cleanup: opening the gym day blurs Move, and the param must still go.
    setTimeout(() => router.setParams({ action: undefined }), 0);
    let target: '/gym/day' | null = null;
    try {
      target = startLinkTarget(loadDraft(), nextSequenceNo(db));
    } catch {
      target = null;
    }
    if (target) router.push(target);
  }, [focused, start, db, router]);
}
