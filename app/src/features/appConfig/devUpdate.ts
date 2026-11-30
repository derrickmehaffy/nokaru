/**
 * Developer options › App update (__DEV__ only): pretend the server needs a newer app (an
 * app-config minVersionCode above any build), so the update prompt can be seen and tested while
 * the server's /api/app-config isn't built. No network. Refuses outside __DEV__, and
 * DeveloperScreen requires it lazily under __DEV__, so a release bundle never contains it.
 */
import { useAppConfig } from './appConfig';

export const DEV_MIN_VERSION_CODE = 999999;

export function simulateMinVersion(on: boolean): void {
  if (!__DEV__) throw new Error('The update prompt switch exists only in development builds');
  useAppConfig.setState({ minVersionCode: on ? DEV_MIN_VERSION_CODE : null, snoozedAt: null });
}

export function isSimulatingMinVersion(): boolean {
  return useAppConfig.getState().minVersionCode === DEV_MIN_VERSION_CODE;
}
