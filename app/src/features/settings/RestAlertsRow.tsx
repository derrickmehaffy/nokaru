/**
 * Settings › Rest alerts on time: the current Alarms & reminders state, and the way to
 * re-offer it after the gym day's one-time ask. Android only (hidden elsewhere).
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { copy } from '@/features/gym/copy';
import { exactAlarmGranted, exactAlarmSupported, requestExactAlarm } from '@/features/gym/exactAlarm';
import { Row } from './ui';

export function RestAlertsRow({ last }: { last?: boolean }) {
  const supported = exactAlarmSupported();
  const [granted, setGranted] = useState<boolean | null>(null);

  const refresh = useCallback(() => exactAlarmGranted().then(setGranted), []);

  useEffect(() => {
    if (!supported) return;
    let live = true;
    const read = () => void exactAlarmGranted().then((g) => live && setGranted(g));
    read();
    // Revoking it in system settings restarts the app; allowing it doesn't: re-read on return.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [supported]);

  if (!supported) return null;
  return (
    <Row
      testID="rest-alerts-row"
      icon="alarm"
      title={copy['rest.exact.row']}
      sub={copy['rest.exact.row.sub']}
      value={granted === null ? undefined : granted ? copy['rest.exact.on'] : copy['rest.exact.off']}
      onPress={() => {
        void requestExactAlarm().then(() => refresh());
      }}
      last={last}
    />
  );
}
