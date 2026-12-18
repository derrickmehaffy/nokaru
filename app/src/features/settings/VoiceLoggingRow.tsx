/**
 * Settings › Gym › Voice logging (settings audit 2026-12-17, E): a pointer, not a second switch.
 * Voice logging is on while a connected app holds Gym write (mcp-voice-control.md); the row says so,
 * names the app, and opens Claude access, where that level is set.
 */
import { useEffect, useState } from 'react';
import { useRouter, type Href } from 'expo-router';

import { fetchConnectedApps } from '@/features/claudeAccess/api';
import { levelOf } from '@/features/claudeAccess/areas';
import { errorKind } from '@/features/meal/logSafe';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { settingsCopy } from './copy';
import { Row } from './ui';

/** The first connected app that can log sets, or null; undefined until known (or when it can't be read). */
export function useVoiceApp(enabled = true): string | null | undefined {
  const online = useNetwork((s) => s.online);
  const [app, setApp] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled || online === false) return;
    let live = true;
    fetchConnectedApps()
      .then((r) => {
        if (!live) return;
        const holder = r.apps.find((a) => a.areas != null && levelOf(a.areas, 'gym') === 'write');
        setApp(holder ? holder.clientHost : null);
      })
      .catch((e: unknown) => console.warn('settings: could not read the connected apps', errorKind(e)));
    return () => {
      live = false;
    };
  }, [enabled, online]);
  return app;
}

export function VoiceLoggingRow() {
  const router = useRouter();
  // Only on a server that takes voice-logged sets (app-config liveCommands): no connected-apps read otherwise
  const voice = useAppConfig((s) => s.liveCommands);
  const app = useVoiceApp(voice);
  if (!voice) return null;
  const sub = app === undefined ? settingsCopy['gym.voice.unknown'] : app === null ? settingsCopy['gym.voice.off'] : settingsCopy['gym.voice.on'].replace('{app}', app);
  return <Row testID="voice-logging-row" icon="mic" title={settingsCopy['gym.voice']} sub={sub} onPress={() => router.push('/settings/claude' as Href)} />;
}
