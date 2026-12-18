/**
 * Settings › Gym › GPS distance (settings audit 2026-12-17, D): each outdoor workout type's GPS
 * switch, the same value Move's type picker remembers, so it can be checked and turned off without
 * starting a workout. Turning one on here needs the location permission already held: the first
 * time goes through Move, where the in-app disclosure comes before Android's ask (gps-distance §4).
 */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { typeName } from '@/features/activity/copy';
import { GPS_TYPES, type GpsType } from '@/features/activity/gps/distance';
import { gpsAvailable, gpsPreferred, locationHeld, setGpsPreferred } from '@/features/activity/gps/tracking';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { SwitchRow } from '@/features/gyms/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, label } from '@/theme/type';
import { settingsCopy } from './copy';

export function GpsDistanceRows() {
  const { t } = useTheme();
  const flag = useAppConfig((s) => s.gpsDistance);
  const [on, setOn] = useState<Record<GpsType, boolean>>(() => Object.fromEntries(GPS_TYPES.map((k) => [k, gpsPreferred(k)])) as Record<GpsType, boolean>);
  const [needsMove, setNeedsMove] = useState(false);
  if (!flag || !gpsAvailable()) return null;
  const change = (type: GpsType, next: boolean) => {
    // On only with the permission already held: the disclosure and Android's ask stay on Move
    if (next && locationHeld() === 'none') {
      setNeedsMove(true);
      return;
    }
    setGpsPreferred(type, next);
    setOn((o) => ({ ...o, [type]: gpsPreferred(type) }));
    setNeedsMove(false);
  };
  return (
    <View testID="gps-distance-rows" style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={[label, { color: t.muted, paddingHorizontal: 4, paddingTop: 8 }]}>
        {settingsCopy['gym.activities']}
      </Text>
      <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>{settingsCopy['gym.activities.sub']}</Text>
      {GPS_TYPES.map((type) => (
        <SwitchRow key={type} testID={`gps-type-${type}`} title={typeName(type)} on={on[type]} onChange={(v) => change(type, v)} />
      ))}
      {needsMove ? (
        <Text testID="gps-first-time" accessibilityLiveRegion="polite" style={[caption, { color: t.text, paddingHorizontal: 4 }]}>
          {settingsCopy['gym.activities.firstTime']}
        </Text>
      ) : null}
    </View>
  );
}
