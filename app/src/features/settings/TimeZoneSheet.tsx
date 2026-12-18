/**
 * Settings › Appearance & units › Time zone (preferences.md §6): the profile's `timezone`, an IANA
 * name only (never an offset). The phone's current zone is offered first; the runtime's zone list,
 * when it has one, can be searched for the rest. A choice applies from the next entry: entries
 * already logged keep their dates.
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Field } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { Sheet } from './ui';

export const timeZoneCopy = {
  // App copy, new for sign-off (preferences.md §6)
  row: 'Time zone',
  title: 'Time zone',
  help: 'New entries use it. Entries you’ve already logged keep their dates.',
  phone: 'This phone: {zone}',
  search: 'Search time zones',
  cancel: 'Cancel',
} as const;

const MAX_SHOWN = 30;

/** Whether this runtime knows the zone, as an IANA name (an offset like +05:00 never passes). */
export function isZoneName(zone: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(zone) || /^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The runtime's zone list, or none when it can't say (then only the phone's and the current zone are offered). */
function zoneList(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    return typeof intl.supportedValuesOf === 'function' ? intl.supportedValuesOf('timeZone').filter(isZoneName) : [];
  } catch {
    return [];
  }
}

export function TimeZoneSheet({ current, phone, busy, onPick, onDismiss }: { current: string; phone: string; busy: boolean; onPick: (zone: string) => void; onDismiss: () => void }) {
  const { t } = useTheme();
  const [query, setQuery] = useState('');
  const all = useMemo(() => zoneList(), []);
  const q = query.trim().toLowerCase().replace(/\s+/g, '_');
  const firsts = [...new Set([phone, current])].filter(isZoneName);
  const found = q ? all.filter((z) => z.toLowerCase().includes(q) && !firsts.includes(z)).slice(0, MAX_SHOWN) : [];
  const choice = (zone: string, label: string) => {
    const on = zone === current;
    return (
      <Pressable
        key={zone}
        testID={`time-zone-${zone}`}
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityState={{ checked: on, disabled: busy }}
        disabled={busy}
        onPress={() => onPick(zone)}
        style={({ pressed }) => [styles.choice, { backgroundColor: on ? t.surfaceHi : t.surface2, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={[body, { color: t.text, flex: 1, fontFamily: on ? fonts.body600 : fonts.body400 }]}>{label}</Text>
        {on ? <Icon name="check" color={t.accent} /> : null}
      </Pressable>
    );
  };
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {timeZoneCopy.title}
      </Text>
      <Text style={[caption, { color: t.muted }]}>{timeZoneCopy.help}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={timeZoneCopy.title} style={{ gap: 6 }}>
        {firsts.map((z) => choice(z, z === phone ? timeZoneCopy.phone.replace('{zone}', z) : z))}
        {all.length > 0 ? (
          <Field label={timeZoneCopy.search} value={query} onChangeText={setQuery} testID="time-zone-search" autoCapitalize="none" autoCorrect={false} />
        ) : null}
        {found.map((z) => choice(z, z))}
      </View>
      <Button variant="plain" title={timeZoneCopy.cancel} disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.md, paddingHorizontal: 14 },
});
