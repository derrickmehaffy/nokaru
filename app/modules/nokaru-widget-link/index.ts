/**
 * Local Expo module (Android only): the extras a quick-log widget tap put on the intent that
 * opened MainActivity. The widget's receiver (android/.../QuickLog.kt) adds the per-install token
 * as an intent extra, never in the nokaru:// URI, so JS can tell a real widget tap from any other
 * app firing the same link. Null where the native module isn't linked (jest, iOS, web, an older
 * dev client): use src/features/widget/links.ts, which then never trusts a link.
 */
import { requireOptionalNativeModule } from 'expo';

export interface WidgetLaunch {
  /** The nokaru:// URI the intent carried. */
  uri: string;
  /** The token the receiver attached (64 lowercase hex characters). */
  token: string;
  /** How long ago the receiver sent the intent (ms, monotonic clock). */
  ageMs: number;
}

export interface NokaruWidgetLinkModule {
  /**
   * The latest intent's widget extras (the launch intent, or the last onNewIntent), or null: no
   * extras, an intent re-delivered from recents, or already cleared. Reads only.
   */
  peekLaunch(): WidgetLaunch | null;
  /** Removes the widget extras from the latest intent, so they can't be read again. */
  clearLaunch(): void;
  /**
   * An id for the intent that started the current activity: the same after a recreate (font,
   * dark mode or display size change), new for each new launch. Null with no activity (the
   * launcher activity counts from its creation, before React Native resumes it). Missing
   * in dev clients built before it.
   */
  launchKey?(): string | null;
  /**
   * The nokaru:// link of the current activity's latest intent (a new intent delivered to it, else
   * its launch intent; a VIEW intent, not re-opened from recents), or null: no link (the launcher
   * icon), another scheme, or no activity. Works before React Native has the activity (the first
   * open after an app update), so JS can use it when expo-router fell back to the root
   * (src/features/widget/launchOnce.ts). Missing in dev clients built before it.
   */
  launchUri?(): string | null;
  /**
   * The system's dynamic colours (Android 12+, Material You) for the widgets, as #RRGGBB per theme
   * and role (#1020), or null: below Android 12, or unreadable. Missing in dev clients built before it.
   */
  systemPalette?(): SystemPalette | null;
}

export type PaletteRoles = { surface: string; surface2: string; accent: string; text: string };
export type SystemPalette = { light: PaletteRoles; dark: PaletteRoles };

export default requireOptionalNativeModule<NokaruWidgetLinkModule>('NokaruWidgetLink');
