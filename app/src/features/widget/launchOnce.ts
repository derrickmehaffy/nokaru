/**
 * A launch link's one-shot params are used once per launch intent, not once per mount (QA 1's
 * pre-release pass, follow-up 3). `nokaru:///?focus=log` (the "Log food" shortcut) or the widget's
 * `nokaru://today?action=meal` focuses Today's log box; when the activity is recreated (a font
 * size, dark mode or display size change) the whole app remounts and expo-router reads the same
 * launch link again, which focused the box (and brought the keyboard back) a second time.
 *
 * `launchPath` is called for the initial link of each mount (app/+native-intent.tsx). The first
 * mount for a launch intent gets the link as it is and records the intent's id (with the link) (the native
 * module's launchKey: the same after a recreate, new for every new launch); a later mount for the
 * same intent gets it without its one-shot params (`focus`, `action`), so it opens the same screen
 * and does nothing else. Links that arrive while the app is open (a new widget tap, a shortcut)
 * aren't initial and are never touched. The ids live in this module: they last as long as the JS
 * runtime, which a recreate keeps and a new process doesn't.
 *
 * Without the native function (jest without a mock, iOS, a dev client built before it) every link
 * passes unchanged, as before.
 *
 * The first widget tap after an app update: the update's widget redraw started the JS runtime with
 * no activity and the system re-opened the app's task from recents with a plain launcher intent,
 * so the tap reached MainActivity as a new intent before JS mounted (React Native's "url" event had
 * no listener) and the initial URL was the launcher's (none). expo-router then opened the bare root
 * and the widget's action was lost (an initial-URL read that times out after 150 ms in
 * expo-router/build/fork/getInitialURLWithTimeout.js ends the same way). So an initial bare-root
 * link is swapped for the native module's launchUri (the nokaru:// link of the activity's latest
 * intent; null for a launch without one, so the launcher icon still opens the root) before the
 * once-per-launch rule above.
 */
import * as Linking from 'expo-linking';

import WidgetLink from '../../../modules/nokaru-widget-link';

/** The params a launch link may act on once: Today's focus, the widget's action. */
export const ONE_SHOT_PARAMS = ['focus', 'action'] as const;

const used = new Set<string>();

function currentLaunchKey(): string | null {
  try {
    const key = WidgetLink?.launchKey?.() ?? null;
    return typeof key === 'string' && key.length > 0 ? key : null;
  } catch {
    return null;
  }
}

function currentLaunchUri(): string | null {
  try {
    const uri = WidgetLink?.launchUri?.() ?? null;
    return typeof uri === 'string' && uri.length > 0 ? uri : null;
  } catch {
    return null;
  }
}

/** expo-router's fallback when it has no launch link (Linking.createURL('/')), or null. */
function rootUrl(): string | null {
  try {
    return Linking.createURL('/');
  } catch {
    return null;
  }
}

/**
 * True for a bare root link: no route, no query, no fragment (`nokaru:///`, `nokaru://`, `/`), or
 * exactly expo-router's own root URL (a dev client's includes the dev server's host).
 */
export function isBareRoot(path: string): boolean {
  const rest = path.replace(/^[A-Za-z][A-Za-z0-9+.-]*:/, '');
  if (/^\/*$/.test(rest)) return true;
  return path === rootUrl();
}

/** `path` without its one-shot params; the path and any other params are kept as they are. */
export function withoutOneShotParams(path: string): string {
  const q = path.indexOf('?');
  if (q < 0) return path;
  const hash = path.indexOf('#', q);
  const query = path.slice(q + 1, hash < 0 ? undefined : hash);
  const kept = query
    .split('&')
    .filter((pair) => pair !== '' && !(ONE_SHOT_PARAMS as readonly string[]).includes(decodeURIComponent(pair.split('=')[0])));
  return path.slice(0, q) + (kept.length ? `?${kept.join('&')}` : '') + (hash < 0 ? '' : path.slice(hash));
}

/**
 * The path to open for a system link: an initial bare root becomes the launch intent's link when
 * it has one; an initial link whose launch intent was already opened once in this runtime loses
 * its one-shot params; everything else is returned unchanged.
 */
export function launchPath(path: string, initial: boolean): string {
  if (!initial) return path;
  // expo-router fell back to the root: use the launch intent's own link if it has one
  if (isBareRoot(path)) {
    const uri = currentLaunchUri();
    if (uri) path = uri;
  }
  const id = currentLaunchKey();
  if (!id) return path;
  // The link too: the same intent always carries the same link, so this only matters to a test
  const key = `${id}|${path}`;
  if (used.has(key)) return withoutOneShotParams(path);
  used.add(key);
  return path;
}

/** Tests only: forget the launches seen (a new process). */
export function resetLaunchesForTests(): void {
  used.clear();
}
