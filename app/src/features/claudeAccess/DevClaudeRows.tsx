/**
 * Developer options › Claude access (__DEV__ only): the demo switch (devDemo.ts). Renders nothing
 * outside __DEV__; DeveloperScreen also requires it lazily under __DEV__, so release bundles drop it.
 */
import { Row } from '@/features/settings/ui';
import { setClaudeDemo, useClaudeDemo } from './devDemo';

export function DevClaudeRows() {
  const on = useClaudeDemo((s) => s.on);
  if (!__DEV__) return null;
  return (
    <Row
      testID="dev-claude-demo"
      icon="smart_toy"
      title={on ? 'Stop the Claude access demo' : 'Claude access demo'}
      sub="Two sample connected apps, in memory only; no network"
      onPress={() => setClaudeDemo(!on)}
      last
    />
  );
}
