/**
 * An activity summary's heart-rate bands (heart-rate-zones.md, Z1): "Light 8 min · Moderate 22 min ·
 * Vigorous 4 min", with one muted note on where the maximum came from. Cardio types only; nothing
 * without dense heart-rate samples or a maximum. In medication mode a note replaces the bands, only
 * where they would show. Read from Health Connect when the summary opens: nothing is stored or sent.
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { heartRateSamples } from '@/features/health/hc';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption } from '@/theme/type';

import { ageOn, estimatedMaxHr, useOwnMaxHr, ZONE_TYPES, zoneMinutes, type ZoneMinutes } from './hrZones';
import type { ActivityType } from './timer';

// App copy, signed off by the PM (2026-12-18): heart-rate-zones.md Z1. Never "fat burn", "zone 2",
// targets or advice.
export const hrZonesCopy = {
  line: (z: ZoneMinutes) => `Light ${z.light} min · Moderate ${z.moderate} min · Vigorous ${z.vigorous} min`,
  spoken: (z: ZoneMinutes) =>
    `Heart rate: light ${z.light} ${z.light === 1 ? 'minute' : 'minutes'}, moderate ${z.moderate} ${z.moderate === 1 ? 'minute' : 'minutes'}, vigorous ${z.vigorous} ${z.vigorous === 1 ? 'minute' : 'minutes'}`,
  estimated: 'Estimated from your age. Zones can be off by about 10 beats a minute either way; set your own maximum in Settings if you know it.',
  own: (max: number) => `From your maximum heart rate, ${max} bpm.`,
  ownSpoken: (max: number) => `From your maximum heart rate, ${max} beats per minute.`,
  medication: 'Some medicines change heart rate, so zones may not match effort. Your effort rating is the better guide.',
} as const;

export function HrZonesLine({ type, startedAt, endedAt, localDate }: { type: ActivityType; startedAt: string; endedAt: string; localDate: string }) {
  const { t } = useTheme();
  const birthDate = useProfile((s) => s.profile?.birthDate ?? null);
  const medication = useProfile((s) => s.profile?.medicationMode === true);
  const own = useOwnMaxHr();
  const cardio = ZONE_TYPES.includes(type);
  const max = own ?? estimatedMaxHr(ageOn(birthDate, localDate));
  const [zones, setZones] = useState<ZoneMinutes | null>(null);

  useEffect(() => {
    if (!cardio || max == null) return;
    let live = true;
    void heartRateSamples(startedAt, endedAt).then((samples) => {
      if (live) setZones(zoneMinutes(samples, max, Date.parse(startedAt), Date.parse(endedAt)));
    });
    return () => {
      live = false;
    };
  }, [cardio, max, startedAt, endedAt]);

  // Only where bands would show (heart rate read, dense enough): in medication mode, the note instead
  if (!cardio || !zones || max == null) return null;
  if (medication) {
    return (
      <Text testID="activity-zones-medication" style={[caption, { color: t.muted }]}>
        {hrZonesCopy.medication}
      </Text>
    );
  }
  return (
    <View testID="activity-zones" style={{ gap: 2 }}>
      <Text accessibilityLabel={hrZonesCopy.spoken(zones)} style={[body, { color: t.text }]}>
        {hrZonesCopy.line(zones)}
      </Text>
      <Text
        testID="activity-zones-note"
        accessibilityLabel={own != null ? hrZonesCopy.ownSpoken(own) : hrZonesCopy.estimated}
        style={[caption, { color: t.muted }]}
      >
        {own != null ? hrZonesCopy.own(own) : hrZonesCopy.estimated}
      </Text>
    </View>
  );
}
