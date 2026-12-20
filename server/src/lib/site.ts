/**
 * Nokaru's website. Links that only the app can act on (change of email) send a browser there, to
 * the page that says to open them on the phone with the app (#175).
 */
export const SITE_ORIGIN = 'https://nokaru.app';
export const OPEN_IN_APP_URL = `${SITE_ORIGIN}/open-in-app/`;
/**
 * The API's own address for that page (`GET /api/links/open-in-app`, src/api/links): a path on this
 * server, which redirects to {@link OPEN_IN_APP_URL}. Auth flows send a browser here, so their
 * callback is always on the API's own origin.
 */
export const OPEN_IN_APP_PATH = '/api/links/open-in-app';

/**
 * The web app's origins (docs/contracts/web-session.md §1): a sign-in from exactly one of these makes
 * a `web` session. A constant, not an environment variable. These are not in TRUSTED_ORIGINS: they
 * count only for the web session's own routes, never for the phone's or the connector page's cookie.
 */
export const WEB_ORIGINS: readonly string[] = Object.freeze([SITE_ORIGIN]);

/** Exactly one of {@link WEB_ORIGINS}: scheme, host and port compared as a string, nothing looser. */
export const isWebOrigin = (origin: unknown): origin is string => typeof origin === 'string' && WEB_ORIGINS.includes(origin);
