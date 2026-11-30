import { Redirect, useRouter, type Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { useLocalDate } from '@/features/today/useTodayData';
import { useProfile } from '@/state/profile';
import { deviceTimeZone } from '@/setup/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';
import { useIsWide } from '@/ui/layout';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SplitPane } from '@/ui/SplitPane';
import { historyCopy } from './copy';
import { HistoryDayScreen } from './HistoryDayScreen';
import { HistoryList } from './HistoryList';
import { addDays } from './logic';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * History (routes /history and /history/[date]). On the cover the list and a past day are
 * separate screens; on the inner screen the list sits beside the open day (yesterday by
 * default). Today's row leads to Today; a future or malformed date goes back to the list.
 */
export function HistoryScreen({ date }: { date?: string }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const wide = useIsWide();
  const profile = useProfile((s) => s.profile);
  const tz = profile?.timezone ?? deviceTimeZone();
  const today = useLocalDate(tz);

  if (date !== undefined) {
    if (date === today) return <Redirect href="/" />;
    if (!ISO_DATE.test(date) || Number.isNaN(Date.parse(date)) || date > today) return <Redirect href={'/history' as Href} />;
  }

  const open = (d: string) => {
    if (d === today) router.navigate('/');
    else if (date !== undefined) router.replace(`/history/${d}` as Href);
    else router.push(`/history/${d}` as Href);
  };

  // Cover: a past day is its own screen
  if (date !== undefined && !wide) return <HistoryDayScreen db={db} date={date} />;

  const selected = date ?? addDays(today, -1);
  const list = <HistoryList db={db} today={today} profile={profile} selected={wide ? selected : null} onOpen={open} />;
  return (
    <View testID="history" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={historyCopy.title} eyebrow={historyCopy.eyebrow} back />
      <SplitPane
        listWidth={360}
        list={list}
        detail={
          selected >= (profile?.startDate ?? selected) ? (
            <HistoryDayScreen db={db} date={selected} embedded />
          ) : (
            <View style={styles.empty}>
              <Text style={[body, { color: t.muted }]}>{historyCopy['detail.empty']}</Text>
            </View>
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
