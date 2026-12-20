/**
 * The widget store: what the quick-log widget may show, in the kv store. It holds nothing that
 * identifies the account: only 'ready' (signed in with a profile) or 'signedOut', plus the
 * per-install token (token.ts). The headless widget task (task.tsx) reads it; the app writes it
 * when the auth status changes and redraws the widget.
 */
import Storage from 'expo-sqlite/kv-store';
import { requestWidgetUpdate } from 'react-native-android-widget';

import type { AuthStatus } from '@/auth/state';

import { QUICK_LOG_WIDGET, renderQuickLog, type WidgetMode } from './QuickLogWidget';
import { updateLeftTodayWidgets } from './leftTodayDraw';
import { writeLeftSnapshot } from './leftToday';
import { ensureWidgetToken, rotateWidgetToken } from './token';

export const WIDGET_MODE_KEY = 'widget.mode';

/** The stored mode; anything but an explicit 'ready' is signed out. */
export function readWidgetMode(): WidgetMode {
  try {
    return Storage.getItemSync(WIDGET_MODE_KEY) === 'ready' ? 'ready' : 'signedOut';
  } catch {
    return 'signedOut';
  }
}

/** The widget's mode for an auth status, or null while it's still loading (keep what's stored). */
export function widgetModeFor(status: AuthStatus): WidgetMode | null {
  if (status === 'loading') return null;
  return status === 'member' ? 'ready' : 'signedOut';
}

/** What a draw of the widget needs, read from the store (a token is made only when it's ready). */
export function widgetDrawState(): { mode: WidgetMode; token: string | null } {
  const mode = readWidgetMode();
  return { mode, token: mode === 'ready' ? ensureWidgetToken() : null };
}

/** Redraws every placed quick-log widget from the store. Never throws (no widget: nothing). */
export async function updateQuickLogWidget(): Promise<void> {
  try {
    await requestWidgetUpdate({
      widgetName: QUICK_LOG_WIDGET,
      renderWidget: ({ width, height }) => renderQuickLog({ ...widgetDrawState(), width, height }),
    });
  } catch (e) {
    console.warn('widget: could not update the quick-log widget', e);
  }
}

/** Stores `mode` and redraws when it changed (or `force`: the token was rotated). */
export function setWidgetMode(mode: WidgetMode, { force = false }: { force?: boolean } = {}): void {
  let changed = force;
  try {
    if (readWidgetMode() !== mode || Storage.getItemSync(WIDGET_MODE_KEY) == null) {
      Storage.setItemSync(WIDGET_MODE_KEY, mode);
      changed = true;
    }
  } catch (e) {
    console.warn('widget: could not store the widget mode', e);
  }
  if (changed) {
    void updateQuickLogWidget();
    void updateLeftTodayWidgets();
  }
}

/**
 * Sign-out, account delete, server switch (and the account guard's wipe): a new token, so no tap
 * drawn for the old session is trusted, and the widget redrawn signed out at once.
 */
export function resetWidgetForSignOut(): void {
  rotateWidgetToken();
  // The "left today" numbers belong to the account (#951): gone, and its widgets drawn without one
  writeLeftSnapshot(null);
  setWidgetMode('signedOut', { force: true });
}

/**
 * Keeps the widget's mode in step with the auth status (installed once by the root layout).
 * Returns the unsubscribe.
 */
export function installWidgetSync(subscribe: (listener: (status: AuthStatus) => void) => () => void, current: AuthStatus): () => void {
  const apply = (status: AuthStatus) => {
    const mode = widgetModeFor(status);
    if (mode) setWidgetMode(mode);
  };
  apply(current);
  return subscribe(apply);
}
