/**
 * Progress › Body › Progress photos (P10 PR B, design §4): the photos by day, Compare (two days of
 * one pose side by side), a full view, Delete one and Delete all. Photos are added with the in-app
 * camera (CaptureScreen) or the system photo picker. FLAG_SECURE for the whole screen and its
 * sheets (S3). The user's own photos only: no scores, filters, editing or sharing.
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { useLocalDate } from '@/features/today/useTodayData';
import { useSecureScreen } from '@/features/security/secureScreen';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { BodyImage } from './BodyImage';
import { dayText, pfmt, photoCopy } from './copy';
import { deleteAllPhotos, deletePhoto, listPhotos, reconcilePhotos, savePhoto, setPhotosOn } from './data';
import { BODY_POSES, type BodyPhotoRow, type BodyPose } from './schema';

/** Picks one photo with Android's photo picker (no permission; READ_MEDIA_IMAGES stays blocked). */
async function pickFromGallery(): Promise<{ uri: string; width: number; height: number } | null> {
  try {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: false });
    const a = r.canceled ? undefined : r.assets?.[0];
    return a ? { uri: a.uri, width: a.width, height: a.height } : null;
  } catch {
    return null;
  }
}

export function BodyPhotosScreen() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const today = useLocalDate(tz);
  useSecureScreen(true);
  // Rows and files in step before the first read (a sign-out deleted the files; a save was cut short)
  useState(() => reconcilePhotos(db));
  const rows = useLive(() => listPhotos(db), [db], ['body_photos']);
  const [pose, setPose] = useState<BodyPose>('front');
  const [viewing, setViewing] = useState<BodyPhotoRow | null>(null);
  const [comparing, setComparing] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmOne, setConfirmOne] = useState(false);
  const [error, setError] = useState(false);

  const days = useMemo(() => {
    const by = new Map<string, BodyPhotoRow[]>();
    for (const r of rows) by.set(r.localDate, [...(by.get(r.localDate) ?? []), r]);
    return [...by.entries()];
  }, [rows]);

  const pick = async () => {
    setError(false);
    const photo = await pickFromGallery();
    if (!photo) return;
    if (!(await savePhoto(db, photo, today, pose))) setError(true);
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={photoCopy.title} back />
      <ScrollView contentContainerStyle={styles.content}>
        <PosePicker pose={pose} onChange={setPose} />
        <View style={styles.row}>
          <Button icon="photo_camera" title={photoCopy.take} onPress={() => router.push({ pathname: '/body-capture', params: { pose } })} />
          <Button variant="secondary" icon="photo_library" title={photoCopy.pick} onPress={() => void pick()} />
        </View>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {photoCopy.saveFailed}
          </Text>
        ) : null}
        {rows.length === 0 ? (
          <Text style={[caption, { color: t.muted }]}>{photoCopy.empty}</Text>
        ) : (
          <>
            <Button variant="secondary" icon="compare" title={photoCopy.compare} onPress={() => setComparing(true)} />
            {days.map(([date, photos]) => (
              <View key={date} style={{ gap: 8 }} testID={`body-photos-day-${date}`}>
                <Text style={[sectionLabel, { color: t.muted }]}>{dayText(date)}</Text>
                <View style={styles.row}>
                  {photos.map((p) => (
                    <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={pfmt(photoCopy.photoLabel, { pose: photoCopy.pose[p.pose], date: dayText(date) })} onPress={() => setViewing(p)} style={styles.thumbWrap}>
                      <BodyImage file={p.file} style={[styles.thumb, { backgroundColor: t.surface2 }]} testID={`body-photo-${p.id}`} />
                      <Text style={[caption, { color: t.muted }]}>{photoCopy.pose[p.pose]}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
            <Button variant="plain" icon="delete" title={photoCopy.deleteAll} onPress={() => setConfirmAll(true)} />
          </>
        )}
        {rows.length > 0 ? <Text style={[caption, { color: t.muted }]}>{photoCopy.turnOffNote}</Text> : null}
        <Button
          variant="plain"
          title={photoCopy.turnOff}
          onPress={() => {
            setPhotosOn(false);
            router.back();
          }}
        />
      </ScrollView>

      {viewing ? (
        <AdaptiveSheet open onClose={() => {
            setConfirmOne(false);
            setViewing(null);
          }} cover="full" inner="pane" title={pfmt(photoCopy.photoLabel, { pose: photoCopy.pose[viewing.pose], date: dayText(viewing.localDate) })} testID="body-photo-full">
          <View style={{ gap: 12 }}>
            <BodyImage file={viewing.file} style={styles.full} />
            {confirmOne ? (
              <View accessibilityRole="alert" style={{ gap: 8 }} testID="body-photo-delete-confirm">
                <Text style={[body, { color: t.text }]}>{photoCopy.deleteOneTitle}</Text>
                <Text style={[caption, { color: t.muted }]}>{photoCopy.deleteOneBody}</Text>
                <Button
                  icon="delete"
                  title={photoCopy.deleteOne}
                  onPress={() => {
                    deletePhoto(db, viewing.id);
                    setConfirmOne(false);
                    setViewing(null);
                  }}
                />
                <Button variant="plain" title={photoCopy.cancel} onPress={() => setConfirmOne(false)} />
              </View>
            ) : (
              <Button variant="secondary" icon="delete" title={photoCopy.deleteOne} onPress={() => setConfirmOne(true)} />
            )}
            <Button variant="plain" title={photoCopy.close} onPress={() => setViewing(null)} />
          </View>
        </AdaptiveSheet>
      ) : null}

      {comparing ? <CompareSheet rows={rows} initialPose={pose} onClose={() => setComparing(false)} /> : null}

      {confirmAll ? (
        <AdaptiveSheet open onClose={() => setConfirmAll(false)} cover="bottom" inner="pane" title={photoCopy.deleteAllTitle} testID="body-photos-delete-all">
          <View style={{ gap: 12 }}>
            <Text style={[body, { color: t.text }]}>{pfmt(photoCopy.deleteAllBody, { count: rows.length })}</Text>
            <Button
              icon="delete"
              title={photoCopy.deleteAll}
              onPress={() => {
                deleteAllPhotos(db);
                setConfirmAll(false);
              }}
            />
            <Button variant="plain" title={photoCopy.cancel} onPress={() => setConfirmAll(false)} />
          </View>
        </AdaptiveSheet>
      ) : null}
    </View>
  );
}

export function PosePicker({ pose, onChange }: { pose: BodyPose; onChange: (p: BodyPose) => void }) {
  const { t } = useTheme();
  return (
    <View accessibilityRole="radiogroup" style={styles.row}>
      {BODY_POSES.map((p) => (
        <Pressable
          key={p}
          testID={`body-pose-${p}`}
          accessibilityRole="radio"
          accessibilityState={{ checked: pose === p }}
          onPress={() => onChange(p)}
          style={[styles.chip, { backgroundColor: pose === p ? t.surfaceHi : t.surface2 }]}
        >
          <Text style={[body, { color: t.text }]}>{photoCopy.pose[p]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Two days of one pose side by side: the oldest and the newest to start, either can be changed. */
function CompareSheet({ rows, initialPose, onClose }: { rows: readonly BodyPhotoRow[]; initialPose: BodyPose; onClose: () => void }) {
  const { t } = useTheme();
  const [pose, setPose] = useState<BodyPose>(initialPose);
  const ofPose = useMemo(() => [...rows].filter((r) => r.pose === pose).sort((a, b) => a.localDate.localeCompare(b.localDate) || a.id - b.id), [rows, pose]);
  const [fromIx, setFromIx] = useState(0);
  const [toIx, setToIx] = useState<number | null>(null);
  const from = ofPose[Math.min(fromIx, Math.max(ofPose.length - 1, 0))];
  const to = ofPose[toIx ?? ofPose.length - 1];
  const enough = ofPose.length >= 2 && from && to && from.id !== to.id;
  return (
    <AdaptiveSheet open onClose={onClose} cover="full" inner="pane" title={photoCopy.compare} testID="body-photos-compare">
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        <PosePicker
          pose={pose}
          onChange={(p) => {
            setPose(p);
            setFromIx(0);
            setToIx(null);
          }}
        />
        {!enough ? (
          <Text style={[caption, { color: t.muted }]}>{pfmt(photoCopy.compareEmpty, { pose: photoCopy.pose[pose].toLowerCase() })}</Text>
        ) : (
          <>
            <View style={styles.row}>
              {[from, to].map((p, i) => (
                <View key={i} style={{ flex: 1, gap: 4 }}>
                  <Text style={[label, { color: t.muted }]}>{`${i === 0 ? photoCopy.from : photoCopy.to} · ${dayText(p.localDate)}`}</Text>
                  <BodyImage file={p.file} style={styles.compare} label={pfmt(photoCopy.photoLabel, { pose: photoCopy.pose[p.pose], date: dayText(p.localDate) })} />
                </View>
              ))}
            </View>
            <DateChips label={photoCopy.from} rows={ofPose} selected={from.id} onPick={(i) => setFromIx(i)} />
            <DateChips label={photoCopy.to} rows={ofPose} selected={to.id} onPick={(i) => setToIx(i)} />
          </>
        )}
        <Button variant="plain" title={photoCopy.close} onPress={onClose} />
      </ScrollView>
    </AdaptiveSheet>
  );
}

function DateChips({ label: title, rows, selected, onPick }: { label: string; rows: readonly BodyPhotoRow[]; selected: number; onPick: (i: number) => void }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[label, { color: t.muted }]}>{title}</Text>
      <ScrollView horizontal contentContainerStyle={styles.row}>
        {rows.map((r, i) => (
          <Pressable key={r.id} accessibilityRole="radio" accessibilityState={{ checked: r.id === selected }} onPress={() => onPick(i)} style={[styles.chip, { backgroundColor: r.id === selected ? t.surfaceHi : t.surface2 }]}>
            <Text style={[body, { color: t.text }]}>{dayText(r.localDate)}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14, justifyContent: 'center' },
  thumbWrap: { gap: 4, alignItems: 'center', minWidth: 48 },
  thumb: { width: 96, height: 128, borderRadius: radii.md },
  full: { width: '100%', aspectRatio: 3 / 4, borderRadius: radii.md },
  compare: { width: '100%', aspectRatio: 3 / 4, borderRadius: radii.md },
});
