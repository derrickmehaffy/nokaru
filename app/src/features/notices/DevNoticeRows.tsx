/**
 * Developer options › Notices (__DEV__ only): "Show a sample notice" / "Remove the sample notice"
 * (devSample.ts). Renders nothing outside __DEV__; DeveloperScreen also requires it lazily under
 * __DEV__, so release bundles drop it.
 */
import { now } from '@/data/clock';
import { Row } from '@/features/settings/ui';
import { hasSampleNotice, removeSampleNotice, showSampleNotice } from './devSample';
import { useNotices } from './store';

export function DevNoticeRows() {
  // Re-render when the list changes (the sample shown or removed)
  useNotices((s) => s.notices);
  if (!__DEV__) return null;
  const shown = hasSampleNotice();
  return shown ? (
    <Row
      testID="dev-notice-remove"
      icon="campaign"
      title="Remove the sample notice"
      sub="Takes it off Today and About"
      onPress={() => removeSampleNotice()}
      last
    />
  ) : (
    <Row
      testID="dev-notice-show"
      icon="campaign"
      title="Show a sample notice"
      sub="An important maintenance notice, on this device only; no network"
      onPress={() => showSampleNotice(now())}
      last
    />
  );
}
