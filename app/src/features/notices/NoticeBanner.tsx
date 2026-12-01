import { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { now } from '@/data/clock';
import { NOTICE_ICON, noticesCopy } from './copy';
import { bannerNotice, relevantNotices } from './logic';
import type { Notice } from './schema';
import { syncNoticeAlerts } from './alerts';
import { dismissNotice, installedVersionCode, markNoticesNotified, refreshNotices, useNotices } from './store';

/** Fetch the notices on mount and whenever the app comes back (throttled to every 15 minutes). */
export function useNoticeRefresh(): void {
  useEffect(() => {
    void refreshNotices();
    // Keep the background check registered (or not) to match the opt-in
    void syncNoticeAlerts();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshNotices();
    });
    return () => sub.remove();
  }, []);
}

/** Whether the app is in the foreground, following AppState changes. */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

/** Opens a notice's link in the browser: https only, checked again here. */
export function openNoticeLink(link: string | null): void {
  if (!link) return;
  try {
    if (new URL(link).protocol !== 'https:') return;
  } catch {
    return;
  }
  void Linking.openURL(link).catch(() => undefined);
}

/**
 * Today's notice banner: the first relevant notice not dismissed, under the check-in banner.
 * One calm card for every kind (no red, no warning icon) with Dismiss and, for a link, Open.
 */
export function NoticeBanner({ focused = true }: { focused?: boolean }) {
  useNoticeRefresh();
  const notices = useNotices((s) => s.notices);
  const dismissed = useNotices((s) => s.dismissed);
  const notice = bannerNotice(notices, now(), installedVersionCode(), dismissed);
  // Seen here, so the background check won't also post it as a notification. Only while Today is on
  // screen AND the app is in the foreground: Today stays mounted behind other screens, and stays
  // "focused" after Home, when the background task can refresh the list in this same process (QA
  // on #140: the new notice was marked seen and never posted).
  const active = useAppActive();
  const shownId = notice?.id ?? null;
  useEffect(() => {
    if (shownId && focused && active) markNoticesNotified([shownId]);
  }, [shownId, focused, active]);
  if (!notice) return null;
  return <NoticeCard notice={notice} onDismiss={() => dismissNotice(notice.id)} />;
}

export function NoticeCard({ notice, onDismiss }: { notice: Notice; onDismiss?: () => void }) {
  const { t } = useTheme();
  return (
    // A dismissed notice is marked in words ("Dismissed", under the card), not faded: 0.7 opacity took
    // its text under 4.5:1 (WCAG 1.4.3)
    <View testID={`notice-${notice.id}`} style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <Icon name={NOTICE_ICON[notice.kind]} color={t.accent} />
        <Text accessibilityRole="header" style={[body, styles.title, { color: t.text }]} maxFontSizeMultiplier={1.6}>
          {notice.title}
        </Text>
        {onDismiss ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={noticesCopy['banner.dismiss.spoken']}
            onPress={onDismiss}
            hitSlop={8}
            style={styles.icon}
          >
            <Icon name="close" color={t.muted} />
          </Pressable>
        ) : null}
      </View>
      <Text style={[label, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
        {notice.body}
      </Text>
      {notice.link ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${noticesCopy['banner.open.spoken']}: ${notice.title}`}
          onPress={() => openNoticeLink(notice.link)}
          style={styles.open}
        >
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{noticesCopy['banner.open']}</Text>
          <Icon name="open_in_new" size={18} color={t.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Settings › About › Notices: every relevant notice, dismissed ones too (marked). */
export function NoticesList() {
  const { t } = useTheme();
  useNoticeRefresh();
  const notices = useNotices((s) => s.notices);
  const dismissed = useNotices((s) => s.dismissed);
  const list = relevantNotices(notices, now(), installedVersionCode());
  if (list.length === 0) {
    return <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{noticesCopy['section.empty']}</Text>;
  }
  return (
    <View testID="notices-list" style={{ gap: 8 }}>
      {list.map((n) => (
        <View key={n.id} style={{ gap: 4 }}>
          <NoticeCard notice={n} />
          {dismissed.has(n.id) ? (
            <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{noticesCopy['section.dismissed']}</Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.md, padding: 14, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: fonts.body600 },
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginVertical: -12, marginRight: -12 },
  open: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start' },
});
