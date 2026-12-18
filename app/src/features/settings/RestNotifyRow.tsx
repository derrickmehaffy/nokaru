/**
 * Settings › Gym › Rest-end notification (settings audit 2026-12-17, C): whether "Rest done" may
 * post, and the way back after the gym day's one-time ask was put off with "Not now". A tap asks
 * Android again while it still will; once it won't, the tap opens the app's system settings.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { copy } from '@/features/gym/copy';
import { canAskNotifications, mayNotify, reaskNotifications } from '@/features/gym/notify';
import { Row } from './ui';

export function RestNotifyRow({ last }: { last?: boolean }) {
  const [state, setState] = useState<{ granted: boolean; canAsk: boolean } | null>(null);

  const read = useCallback(async () => {
    const [granted, canAsk] = await Promise.all([mayNotify(), canAskNotifications()]);
    return { granted, canAsk };
  }, []);

  useEffect(() => {
    let live = true;
    const refresh = () => void read().then((s) => live && setState(s));
    refresh();
    // Allowing it in system settings doesn't restart the app: re-read on return
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [read]);

  const press = async () => {
    const r = await reaskNotifications();
    if (r === 'settings') await Linking.openSettings().catch(() => undefined);
    setState(await read());
  };

  const value = state === null ? undefined : state.granted ? copy['rest.exact.on'] : copy['rest.exact.off'];
  const sub = state && !state.granted && !state.canAsk ? copy['rest.notify.settings'] : copy['rest.notify.row.sub'];
  return <Row testID="rest-notify-row" icon="notifications_active" title={copy['rest.notify.row']} sub={sub} value={value} onPress={() => void press()} last={last} />;
}
