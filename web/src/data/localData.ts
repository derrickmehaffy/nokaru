/**
 * Everything the web app keeps in this browser, in one place (Security review 2026-12-17, PM call):
 * - `nokaru.web.token` (sessionStorage): the local-only token (api.ts; never in a hosted build);
 * - `nokaru.web.gymDraft.<user>` (localStorage): a gym session in progress (move/draft.ts);
 * - `nokaru.web.mock.training-plans.<user>` (localStorage): the local-only plans mock.
 * Every key starts with `nokaru.web.`. Sign-out clears them all, except a gym draft the user chose
 * to keep in this browser. Add any new key under the same prefix, and the privacy line must cover it.
 */

export const WEB_KEY_PREFIX = 'nokaru.web.';
export const GYM_DRAFT_PREFIX = `${WEB_KEY_PREFIX}gymDraft.`;

/** Whether this browser holds an in-progress gym session for that user. */
export function hasOpenGymDraft(userId: string | undefined): boolean {
  if (!userId) return false;
  try {
    return localStorage.getItem(GYM_DRAFT_PREFIX + userId) !== null;
  } catch {
    return false;
  }
}

/** Removes every `nokaru.web.` key from this browser's storage, except one user's gym draft when kept. */
export function clearLocalAppData(opts: { keepGymDraftFor?: string } = {}): void {
  const keep = opts.keepGymDraftFor ? GYM_DRAFT_PREFIX + opts.keepGymDraftFor : null;
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (const k of Object.keys(store)) if (k.startsWith(WEB_KEY_PREFIX) && k !== keep) store.removeItem(k);
    } catch {
      /* storage unavailable */
    }
  }
}
