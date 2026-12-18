/**
 * Settings › Appearance & units › Time zone (preferences.md §6): the profile's `timezone`, an IANA
 * name only (never an offset). The phone's current zone is offered first; a search finds the rest,
 * in the runtime's own zone list or, on Hermes (which has none: QA 2 on #898), the list the app
 * bundles (timeZones.json, made by scripts/gen-time-zones.mjs from Node's IANA data). Every name
 * shown passes this runtime's Intl.DateTimeFormat, so one it can't use never appears. A choice
 * applies from the next entry: entries already logged keep their dates.
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Field } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { Sheet } from './ui';
import BUNDLED from './timeZones.json';

const BUNDLED_ZONES: readonly string[] = BUNDLED;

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

/**
 * The names to search: the runtime's list when it has one, else the bundled one. Not checked here:
 * each match is checked with isZoneName as it's shown, so a search never builds ~420 formatters.
 */
export function zoneList(): readonly string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    if (typeof intl.supportedValuesOf === 'function') {
      const own = intl.supportedValuesOf('timeZone');
      if (own.length > 0) return own.includes('UTC') ? own : [...own, 'UTC'];
    }
  } catch {
    // fall through to the bundled list
  }
  return BUNDLED_ZONES;
}

/**
 * Search only (PM 2026-12-18; QA 2 on #916): Node's IANA data still lists these zones under their
 * old ids, so a search for the current name also matches the old id. What's shown and saved stays
 * the id the runtime knows. Keys must be in the list searched (a test checks the bundled one).
 */
export const SEARCH_ALIASES: Readonly<Record<string, string>> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Europe/Kiev': 'Europe/Kyiv',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'America/Godthab': 'America/Nuuk',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Africa/Asmera': 'Africa/Asmara',
  'Pacific/Truk': 'Pacific/Chuuk',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Mendoza': 'America/Argentina/Mendoza',
};

const matches = (zone: string, q: string) => zone.toLowerCase().includes(q) || (SEARCH_ALIASES[zone]?.toLowerCase().includes(q) ?? false);

/** Up to MAX_SHOWN names matching the typed text (or a zone's current name), each one usable here, skipping those already offered. */
export function searchZones(all: readonly string[], query: string, skip: readonly string[]): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, '_');
  if (!q) return [];
  const found: string[] = [];
  for (const z of all) {
    if (found.length >= MAX_SHOWN) break;
    if (matches(z, q) && !skip.includes(z) && isZoneName(z)) found.push(z);
  }
  return found;
}

export function TimeZoneSheet({ current, phone, busy, onPick, onDismiss }: { current: string; phone: string; busy: boolean; onPick: (zone: string) => void; onDismiss: () => void }) {
  const { t } = useTheme();
  const [query, setQuery] = useState('');
  const all = useMemo(() => zoneList(), []);
  const firsts = [...new Set([phone, current])].filter(isZoneName);
  const found = searchZones(all, query, firsts);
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
