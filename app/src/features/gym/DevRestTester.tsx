/**
 * __DEV__ only (Developer options): a 90 s rest with the real alert wiring (useRestAlerts),
 * so the background countdown, "Rest done" timing and the one-time ask can be checked on a
 * device without a server or a gym session. Never rendered in release builds.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, Vibration, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { displayXL } from '@/theme/type';
import { copy } from './copy';
import type { RestState } from './draft';
import { formatClock } from './plan';
import { useRestAlerts } from './restAlerts';
import { newRest, remainingMs } from './timer';
import { GymButton } from './ui';

export function DevRestTester() {
  const { t } = useTheme();
  const [rest, setRest] = useState<RestState | null>(null);
  const restRef = useRef<RestState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const bump = useCallback(() => setNow(Date.now()), []);
  const alerts = useRestAlerts(() => restRef.current, bump);
  const { ended } = alerts;

  const set = (r: RestState | null) => {
    restRef.current = r;
    setRest(r);
  };

  useEffect(() => {
    if (!rest) return;
    const id = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (remainingMs(rest.endAt, n) === 0) {
        Vibration.vibrate([0, 400, 200, 400]);
        ended();
        restRef.current = null;
        setRest(null);
      }
    }, 250);
    return () => clearInterval(id);
  }, [rest, ended]);

  return (
    <View style={{ gap: 8 }}>
      {rest ? (
        <>
          <Text testID="dev-rest-remaining" style={[displayXL, { color: t.text, textAlign: 'center' }]}>
            {formatClock(remainingMs(rest.endAt, now))}
          </Text>
          <GymButton
            label={copy['rest.skip']}
            onLongPress={() => {
              alerts.ended();
              set(null);
            }}
          />
        </>
      ) : (
        <GymButton
          testID="dev-rest-start"
          label={copy['rest.dev.test']}
          onPress={() => {
            const r = newRest(Date.now(), 'Leg press');
            bump();
            set(r);
            alerts.started(r);
          }}
        />
      )}
      {alerts.sheet}
    </View>
  );
}
