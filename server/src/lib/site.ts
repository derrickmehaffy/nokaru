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
