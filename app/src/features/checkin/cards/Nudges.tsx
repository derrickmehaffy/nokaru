/**
 * The check-in's own nudges (the reminder budget, #495: the every-N-weeks ones ride inside the
 * Monday check-in, never their own notification). Each is off until turned on in Settings ›
 * Reminders, and says only what it suggests:
 * - **Waist** (P10): when no waist has been measured in the last 14 days (every other week).
 * - **Progress photos** (P10 PR B): monthly, when photos are on and none was taken in 28 days.
 * Neutral words, no values, no streaks. A button goes there; the check-in closes first.
 */
import { desc } from 'drizzle-orm';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { measurementsBetween } from '@/features/progress/body/data';
import { photosOn, photosSupported } from '@/features/progress/body/photos/data';
import { bodyPhotos } from '@/features/progress/body/photos/schema';
import { useReminderPrefs } from '@/features/reminders/prefs';
import { checkinCopy } from '../copy';
import { Buttons, Card, CardButton, Para } from './ui';

const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
export const WAIST_EVERY_DAYS = 14;
export const PHOTOS_EVERY_DAYS = 28;

/** `today` is the check-in's own day (the review week's end + 1). */
export function CheckInNudges({ db, today, onClose }: { db: Db; today: string; onClose: () => void }) {
  const router = useRouter();
  const waistOn = useReminderPrefs((s) => s.prefs.waist.on);
  const photosNudge = useReminderPrefs((s) => s.prefs.photos.on);
  const bodyOn = useAppConfig((s) => s.bodyMeasurements);
  const recentWaist = useLive(
    () => measurementsBetween(db, minusDays(today, WAIST_EVERY_DAYS - 1), today).some((r) => r.waistCm != null),
    [db, today],
    ['body_measurements'],
  );
  const lastPhoto = useLive(() => db.select({ localDate: bodyPhotos.localDate }).from(bodyPhotos).orderBy(desc(bodyPhotos.localDate)).get()?.localDate ?? null, [db], ['body_photos']);
  const waistDue = waistOn && bodyOn && !recentWaist;
  const photosDue = photosNudge && photosSupported() && photosOn() && (lastPhoto == null || lastPhoto <= minusDays(today, PHOTOS_EVERY_DAYS));
  if (!waistDue && !photosDue) return null;
  const go = (url: string) => {
    onClose();
    router.push(url as Href);
  };
  return (
    <Card testID="card-nudges">
      {waistDue ? <Para testID="checkin-nudge-waist">{checkinCopy['checkin.nudge.waist']}</Para> : null}
      {photosDue ? <Para testID="checkin-nudge-photos">{checkinCopy['checkin.nudge.photos']}</Para> : null}
      <Buttons>
        {waistDue ? <CardButton testID="checkin-nudge-waist-go" title={checkinCopy['checkin.nudge.waist.go']} onPress={() => go('/progress')} /> : null}
        {photosDue ? <CardButton testID="checkin-nudge-photos-go" title={checkinCopy['checkin.nudge.photos.go']} onPress={() => go('/body-photos')} /> : null}
      </Buttons>
    </Card>
  );
}
