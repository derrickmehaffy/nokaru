import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { errorKind } from '@/features/meal/logSafe';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { fetchAccessHistory, type AccessChange } from './api';
import type { AreaRow, Level } from './areas';
import { shortDay } from './copy';

export const historyCopy = {
  title: 'Access history',
  empty: 'No changes yet.',
  more: 'Show more',
  failed: 'Can’t load the access history right now.',
  retry: 'Try again',
  row: '{area}: {from} → {to}',
  migration: 'Lowered at migration',
  cutoff: 'Stopped at the cutoff',
} as const;

const LEVEL: Record<Level, string> = { none: 'Off', read: 'Read', write: 'Write' };
const fmt = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');

type Load = { state: 'closed' } | { state: 'loading'; rows: AccessChange[] } | { state: 'ready'; rows: AccessChange[]; next: string | null } | { state: 'failed'; rows: AccessChange[] };

/**
 * A connection's access history (mcp-one-connector.md §3): every level change, newest first, paged
 * like Changes by Claude. Ids and levels only, named from the area table. Migration and cutoff rows
 * say so; a reason this app doesn't know reads as a plain change. Loaded only when opened.
 */
export function AccessHistory({ appId, table }: { appId: string; table: readonly AreaRow[] }) {
  const { t } = useTheme();
  const [load, setLoad] = useState<Load>({ state: 'closed' });
  const open = load.state !== 'closed';

  const fetchPage = async (rows: AccessChange[], before?: string) => {
    setLoad({ state: 'loading', rows });
    try {
      const page = await fetchAccessHistory(appId, before);
      setLoad({ state: 'ready', rows: [...rows, ...page.history], next: page.nextBefore });
    } catch (e) {
      console.warn('claude access: history failed', errorKind(e));
      setLoad({ state: 'failed', rows });
    }
  };

  const name = (id: string) => table.find((a) => a.id === id)?.label ?? id;
  const rows = load.state === 'closed' ? [] : load.rows;

  return (
    <View testID={`claude-history-${appId}`} style={{ gap: 6 }}>
      <Pressable
        testID={`claude-history-toggle-${appId}`}
        accessibilityRole="button"
        accessibilityLabel={historyCopy.title}
        accessibilityState={{ expanded: open }}
        onPress={() => (open ? setLoad({ state: 'closed' }) : void fetchPage([]))}
        style={styles.toggle}
      >
        <Icon name={open ? 'expand_less' : 'expand_more'} size={22} color={t.accent} />
        <Text style={[label, { color: t.accent }]}>{historyCopy.title}</Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 6 }}>
          {rows.map((h, i) => {
            const why = h.reason === 'migration' ? historyCopy.migration : h.reason === 'cutoff' ? historyCopy.cutoff : null;
            return (
              <View key={`${h.at}-${h.area}-${i}`} testID={`claude-history-row-${i}`} accessible style={{ gap: 1 }}>
                <Text style={[caption, { color: t.text, fontFamily: fonts.body500 }]}>
                  {fmt(historyCopy.row, { area: name(h.area), from: LEVEL[h.from], to: LEVEL[h.to] })}
                </Text>
                <Text style={[caption, { color: t.muted }]}>{[shortDay(h.at), why].filter(Boolean).join(' · ')}</Text>
              </View>
            );
          })}
          {load.state === 'ready' && rows.length === 0 ? <Text style={[caption, { color: t.muted }]}>{historyCopy.empty}</Text> : null}
          {load.state === 'loading' ? <Text style={[caption, { color: t.muted }]}>Loading…</Text> : null}
          {load.state === 'failed' ? (
            <Pressable accessibilityRole="button" onPress={() => void fetchPage(rows)} style={styles.toggle}>
              <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
                {`${historyCopy.failed} ${historyCopy.retry}`}
              </Text>
            </Pressable>
          ) : null}
          {load.state === 'ready' && load.next ? (
            <Pressable testID={`claude-history-more-${appId}`} accessibilityRole="button" onPress={() => void fetchPage(rows, load.next!)} style={styles.toggle}>
              <Text style={[label, { color: t.accent }]}>{historyCopy.more}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, alignSelf: 'flex-start' },
});
