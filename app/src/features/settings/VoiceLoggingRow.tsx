/**
 * Settings › Gym › Voice logging (settings audit 2026-12-17, E): a pointer, not a second switch.
 * Voice logging is on while a connected app holds Gym write (mcp-voice-control.md); the row says so,
 * names the app, and opens Claude access, where that level is set.
 */
import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter, type Href } from 'expo-router';

import { fetchConnectedApps } from '@/features/claudeAccess/api';
import { levelOf } from '@/features/claudeAccess/areas';
import { shortDay } from '@/features/claudeAccess/copy';
import { errorKind } from '@/features/meal/logSafe';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { settingsCopy } from './copy';
import { Row } from './ui';

/** The connected app that can log sets: its host and, for a gym connector, when it stops. */
export interface VoiceApp {
  host: string;
  stopsAt: string | null;
}

/**
 * The first connected app that can log sets, or null; undefined until known (or when it can't be
 * read). Read again each time the screen comes into focus, so a level set in Claude access shows on
 * return (QA 2 on #880).
 */
export function useVoiceApp(enabled = true): VoiceApp | null | undefined {
  const online = useNetwork((s) => s.online);
  const [app, setApp] = useState<VoiceApp | null | undefined>(undefined);
  useFocusEffect(
    useCallback(() => {
      if (!enabled || online === false) return;
      let live = true;
      fetchConnectedApps()
        .then((r) => {
          if (!live) return;
          const holder = r.apps.find((a) => a.areas != null && levelOf(a.areas, 'gym') === 'write');
          setApp(holder ? { host: holder.clientHost, stopsAt: holder.connector === 'gym' ? holder.stopsAt : null } : null);
        })
        .catch((e: unknown) => console.warn('settings: could not read the connected apps', errorKind(e)));
      return () => {
        live = false;
      };
    }, [enabled, online]),
  );
  return app;
}

/** Fills {app} and {date} with a function, so a `$` in a host is never read as a pattern (Security on #880). */
const fill = (template: string, vars: Record<string, string>) => template.replace(/\{(app|date)\}/g, (_, k: string) => vars[k] ?? '');

export function VoiceLoggingRow() {
  const router = useRouter();
  // Only on a server that takes voice-logged sets (app-config liveCommands): no connected-apps read otherwise
  const voice = useAppConfig((s) => s.liveCommands);
  const app = useVoiceApp(voice);
  if (!voice) return null;
  const sub =
    app === undefined
      ? settingsCopy['gym.voice.unknown']
      : app === null
        ? settingsCopy['gym.voice.off']
        : app.stopsAt
          ? fill(settingsCopy['gym.voice.until'], { app: app.host, date: shortDay(app.stopsAt) })
          : fill(settingsCopy['gym.voice.on'], { app: app.host });
  return <Row testID="voice-logging-row" icon="mic" title={settingsCopy['gym.voice']} sub={sub} onPress={() => router.push('/settings/claude' as Href)} />;
}
