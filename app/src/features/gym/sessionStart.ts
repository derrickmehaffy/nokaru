/**
 * An explicit Start, handed from the tap to the gym day route (QA 2's audit: opening
 * `nokaru:///gym/day` started a session by itself). Move's Start, the plan preview's Start session
 * and "Do this again" call `requestStart()` just before they open the route; the route reads it once
 * as it mounts (`startRequested()`) and clears it. It lives in memory only, never in the link, so a
 * link, a reminder or a widget can't carry it: without it, and with no session in progress, the gym
 * day shows the plan preview with its Start session instead of creating a draft. It expires quickly,
 * so a tap whose route never opened can't start a later link's session.
 */

/** How long a Start tap waits for the gym day route to mount. */
export const START_REQUEST_TTL_MS = 30_000;

let requestedAt: number | null = null;

/** A Start tap: the gym day route opened next may create the session. */
export function requestStart(now: number = Date.now()): void {
  requestedAt = now;
}

/** Whether a Start tap is waiting (made in the last START_REQUEST_TTL_MS). Doesn't clear it. */
export function startRequested(now: number = Date.now()): boolean {
  return requestedAt !== null && now >= requestedAt && now - requestedAt <= START_REQUEST_TTL_MS;
}

/** The route has read it: a later link gets no Start from this tap. */
export function clearStartRequest(): void {
  requestedAt = null;
}
