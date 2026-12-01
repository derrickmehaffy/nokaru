/**
 * Developer options › App update (__DEV__ only): "Show the update prompt" / "Stop the update
 * prompt" (devUpdate.ts). Renders nothing outside __DEV__; DeveloperScreen also requires it
 * lazily under __DEV__, so release bundles drop it.
 */
import { Row } from '@/features/settings/ui';
import { useAppConfig } from './appConfig';
import { isSimulatingMinVersion, simulateMinVersion } from './devUpdate';

export function DevUpdateRows() {
  // Re-render when the minimum changes
  useAppConfig((s) => s.minVersionCode);
  if (!__DEV__) return null;
  const on = isSimulatingMinVersion();
  return (
    <Row
      testID="dev-min-version"
      icon="system_update"
      title={on ? 'Stop the update prompt' : 'Show the update prompt'}
      sub="Pretends the server needs a newer app; no network"
      onPress={() => simulateMinVersion(!on)}
      last
    />
  );
}
