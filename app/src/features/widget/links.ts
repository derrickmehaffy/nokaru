/**
 * The quick-log widget's deep links (spec 2026-12-02-widgets-design.md §3):
 *   nokaru://today?action=meal|water|weight   nokaru://move?action=start
 *
 * Any app can fire a nokaru:// link, so the `action` param alone proves nothing. A real widget tap
 * also carries the per-install token as an intent extra (never in the URI: the receiver in
 * modules/nokaru-widget-link adds it). `widgetActionTrusted` checks that extra against the token
 * in app-private storage, in constant time. Screen owners use it before anything that writes
 * (App 2's "+ Water"); everything else only opens a screen and needs no trust.
 *
 * How a handler uses this (App 2's water, for example):
 *   const action = parseWidgetAction(params);           // 'water' | … | null
 *   if (action === 'water' && widgetActionTrusted(params) && widgetDebounceOk(lastAt, now)) {
 *     lastAt = now; markWidgetLaunchHandled(); log the default container with Undo;
 *   }
 *   then clear the param (router.setParams({ action: undefined })) so a re-render can't repeat it.
 * Untrusted: open the screen as usual and write nothing.
 */
import WidgetLink from '../../../modules/nokaru-widget-link';

import { readWidgetToken, WIDGET_TOKEN_PATTERN } from './token';

export const WIDGET_ACTIONS = ['meal', 'water', 'weight', 'start'] as const;
export type WidgetAction = (typeof WIDGET_ACTIONS)[number];

/** Each action's link. The receiver (QuickLog.kt, WidgetLinks.kt) holds the same table. */
export const WIDGET_LINKS: Record<WidgetAction, string> = {
  meal: 'nokaru://today?action=meal',
  water: 'nokaru://today?action=water',
  weight: 'nokaru://today?action=weight',
  start: 'nokaru://move?action=start',
};

/** Which screen each action belongs to: `start` is Move's, the rest are Today's. */
export const WIDGET_ACTION_SCREEN: Record<WidgetAction, 'today' | 'move'> = {
  meal: 'today',
  water: 'today',
  weight: 'today',
  start: 'move',
};

/** A trusted widget tap counts at most once per this window (a double tap, a re-delivered intent). */
export const WIDGET_DEBOUNCE_MS = 5_000;
/** A launch older than this is stale (the receiver sent it; a cold start takes seconds, not minutes). */
export const WIDGET_LAUNCH_MAX_AGE_MS = 60_000;

/** Route params as expo-router gives them (a repeated param is an array). */
export type LinkParams = Readonly<Record<string, string | string[] | undefined>>;

/**
 * The widget action in `params`, from the whitelist only: anything else (an unknown value, a
 * repeated or differently cased param) is null. Other params are ignored.
 */
export function parseWidgetAction(params: LinkParams | null | undefined): WidgetAction | null {
  const raw = params?.action;
  if (typeof raw !== 'string') return null;
  return (WIDGET_ACTIONS as readonly string[]).includes(raw) ? (raw as WidgetAction) : null;
}

/**
 * Compares two strings in time that depends only on their length, never on where they differ.
 * Different lengths are unequal (the token's length is public: 64 hex characters).
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * True only for a real widget tap: `params` hold a whitelisted action, the intent that opened the
 * app carries the widget extras for that same action, it isn't stale or re-delivered from recents,
 * and its token equals the stored one (constant time). Synchronous and side-effect free: it only
 * reads, so calling it twice gives the same answer (debounce with `widgetDebounceOk`).
 */
export function widgetActionTrusted(params: LinkParams | null | undefined): boolean {
  try {
    const action = parseWidgetAction(params);
    if (!action) return false;
    const launch = WidgetLink?.peekLaunch() ?? null;
    if (!launch || typeof launch.token !== 'string' || typeof launch.uri !== 'string') return false;
    if (!(launch.ageMs >= 0 && launch.ageMs <= WIDGET_LAUNCH_MAX_AGE_MS)) return false;
    // The receiver builds the URI from the same table: anything else isn't this action's tap.
    if (launch.uri !== WIDGET_LINKS[action]) return false;
    const stored = readWidgetToken();
    if (!stored || !WIDGET_TOKEN_PATTERN.test(stored) || !WIDGET_TOKEN_PATTERN.test(launch.token)) return false;
    return constantTimeEqual(launch.token, stored);
  } catch {
    return false;
  }
}

/**
 * Pure debounce for a trusted widget action: true when none was accepted in the last
 * `windowMs`. The caller keeps `lastAcceptedAt` (ms) and sets it when this returns true.
 */
export function widgetDebounceOk(
  lastAcceptedAt: number | null | undefined,
  now: number,
  windowMs: number = WIDGET_DEBOUNCE_MS,
): boolean {
  if (lastAcceptedAt == null || !Number.isFinite(lastAcceptedAt)) return true;
  return now - lastAcceptedAt >= windowMs || now < lastAcceptedAt;
}

/** After handling a trusted action: drops the extras, so the same intent can't be trusted again. */
export function markWidgetLaunchHandled(): void {
  try {
    WidgetLink?.clearLaunch();
  } catch {
    // Nothing to clear.
  }
}
