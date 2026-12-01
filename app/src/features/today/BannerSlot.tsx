import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { OutboxCounts } from '@/data/queries';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';

export type BannerKind = 'expired' | 'failed' | 'offline' | 'unreachable' | 'retrying';

/**
 * At most one banner: session expired, then failed ops, then offline (only when the device
 * really is offline, per expo-network), then unreachable (online, but the last flush didn't
 * reach the server: an offline-kind error or a 5xx), then retrying. Pending ops while online
 * show nothing: they are on their way.
 */
export function pickBanner(p: {
  expired: boolean;
  offline: boolean;
  unreachable?: boolean;
  counts: OutboxCounts;
}): BannerKind | null {
  if (p.expired) return 'expired';
  if (p.counts.failed > 0) return 'failed';
  if (p.counts.pending > 0 && p.offline) return 'offline';
  if (p.unreachable && !p.offline) return 'unreachable';
  if (p.counts.retrying > 0) return 'retrying';
  return null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function BannerSlot({
  kind,
  counts,
  onReview,
  onRetry,
  onSignIn,
}: {
  kind: BannerKind | null;
  counts: OutboxCounts;
  onReview: () => void;
  onRetry: () => void;
  onSignIn: () => void;
}) {
  const { t } = useTheme();
  if (!kind) return null;
  let icon: string;
  let title: string;
  let sub: string | null = null;
  let onPress: (() => void) | null = null;
  switch (kind) {
    case 'expired':
      icon = 'lock';
      title = 'Signed out on the server · Sign in';
      sub = 'Your entries are safe.';
      onPress = onSignIn;
      break;
    case 'failed':
      icon = 'sync_problem';
      title = `${plural(counts.failed, 'entry', 'entries')} couldn't sync · Review`;
      onPress = onReview;
      break;
    case 'offline':
      icon = 'cloud_off';
      title = `Offline · ${counts.pending} waiting to sync`;
      sub = 'Saved on your phone.';
      break;
    case 'unreachable':
      // No copy-deck key for this state: the exact string from the QA nit.
      icon = 'cloud_sync';
      title = "Can't reach the server · saving here";
      break;
    case 'retrying':
      icon = 'sync';
      title = 'Sync failed, retrying · Retry now';
      sub = 'Nothing you logged is lost.';
      onPress = onRetry;
      break;
  }
  const content = (
    <>
      <Icon name={icon} color={t.muted} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: t.text }]}>{title}</Text>
        {sub ? <Text style={[caption, { color: t.muted }]}>{sub}</Text> : null}
      </View>
      {onPress ? <Icon name="chevron_right" color={t.muted} /> : null}
    </>
  );
  const style = [styles.banner, { backgroundColor: t.surface, borderColor: t.border }];
  return onPress ? (
    // Live too, so TalkBack announces "couldn't sync" / "retrying" when it appears
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityLiveRegion="polite"
      onPress={onPress}
      style={style}
    >
      {content}
    </Pressable>
  ) : (
    <View accessible accessibilityRole="text" accessibilityLiveRegion="polite" style={style}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  title: { ...body, fontFamily: fonts.body500 },
});
