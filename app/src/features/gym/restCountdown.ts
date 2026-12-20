/**
 * The ongoing rest countdown notification (local module modules/nokaru-rest-countdown).
 * Shown only while the app is backgrounded during rest; GymDayScreen owns the lifecycle.
 * A no-op wherever the native module isn't linked (jest, iOS, web, an older dev client),
 * and every call fails soft.
 */
import { Platform } from 'react-native';

import RestCountdown from '../../../modules/nokaru-rest-countdown';

const native = Platform.OS === 'android' && process.env.NODE_ENV !== 'test' ? RestCountdown : null;

/**
 * The session card (Research 38, item 2): the countdown posted under "Rest done"'s tag (notify.ts
 * restNotifTag), so "Rest done" replaces it in place at the end, with a public version naming no
 * lift. Null tag: our own id (cardio).
 */
export interface CardOpts {
  publicTitle: string;
  tag: string | null;
}

export function showRestCountdown(endAt: number, title: string, body: string, card?: CardOpts): void {
  if (!native || endAt <= Date.now()) return;
  try {
    if (card) native.showCard(endAt, title, body, card.publicTitle, card.tag);
    else native.show(endAt, title, body);
  } catch {
    // ignore
  }
}

/** Clears the countdown or card: our own id, and the one under `tag` when given. */
export function clearRestCountdown(tag: string | null = null): void {
  if (!native) return;
  try {
    native.clearCard(tag);
  } catch {
    // ignore
  }
}

