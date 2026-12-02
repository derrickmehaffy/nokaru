/**
 * The in-app capture view for progress photos (P10 PR B, design §4; Security C2–C4): Nokaru's own
 * CameraX view, never the system camera. A pose guide, and an optional faint outline of the last
 * photo of that pose. The still goes to the app's cache, then savePhoto re-encodes it, moves it to
 * the private folder and deletes the cache files. FLAG_SECURE while the screen shows (C4). The
 * camera is released when the screen closes or the app goes to the background (C3, native).
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLocalDate } from '@/features/today/useTodayData';
import { useSecureScreen } from '@/features/security/secureScreen';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { BodyCameraView, type BodyCameraViewRef } from '../../../../../modules/nokaru-body-camera';
import { BodyImage } from './BodyImage';
import { photoCopy } from './copy';
import { latestOfPose, savePhoto } from './data';
import { BODY_POSES, type BodyPose } from './schema';
import { PosePicker } from './BodyPhotosScreen';

type CameraState = 'asking' | 'denied' | 'ready' | 'unavailable';

export function CaptureScreen() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const today = useLocalDate(tz);
  const param = useLocalSearchParams<{ pose?: string }>().pose;
  const [pose, setPose] = useState<BodyPose>(BODY_POSES.includes(param as BodyPose) ? (param as BodyPose) : 'front');
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [outline, setOutline] = useState(true);
  const [camera, setCamera] = useState<CameraState>(BodyCameraView ? 'asking' : 'unavailable');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const ref = useRef<BodyCameraViewRef>(null);
  useSecureScreen(true);

  useEffect(() => {
    if (!BodyCameraView) return;
    let live = true;
    ImagePicker.requestCameraPermissionsAsync()
      .then((p) => live && setCamera(p.granted ? 'ready' : 'denied'))
      .catch(() => live && setCamera('unavailable'));
    return () => {
      live = false;
    };
  }, []);

  const last = latestOfPose(db, pose);
  const [noFront, setNoFront] = useState(false);
  // No front camera (QA 1 on #475): stay on the back one instead of losing the whole view
  const onCameraError = (error: 'unavailable' | 'no_camera') => {
    if (error === 'no_camera' && facing === 'front') {
      setNoFront(true);
      setFacing('back');
    } else setCamera('unavailable');
  };

  const shoot = async () => {
    if (busy || !ref.current) return;
    setBusy(true);
    setError(false);
    try {
      const shot = await ref.current.takePhoto();
      if ('uri' in shot && (await savePhoto(db, { uri: shot.uri, width: shot.width, height: shot.height }, today, pose))) {
        router.back();
        return;
      }
      setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const Camera = BodyCameraView;
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} testID="body-capture">
      {camera === 'ready' && Camera ? (
        <View style={StyleSheet.absoluteFill}>
          <Camera ref={ref} style={StyleSheet.absoluteFill} facing={facing} onCameraError={(e) => onCameraError(e.nativeEvent.error)} />
          {outline && last ? <BodyImage file={last.file} style={[StyleSheet.absoluteFill, { opacity: 0.3 }]} /> : null}
        </View>
      ) : (
        <View style={[styles.message, { paddingTop: insets.top + 64 }]}>
          {camera === 'asking' ? <ActivityIndicator color={t.text} /> : <Text style={[body, { color: '#fff' }]}>{camera === 'denied' ? photoCopy.denied : photoCopy.noCamera}</Text>}
        </View>
      )}

      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={photoCopy.close} onPress={() => router.back()} style={[styles.round, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
          <Icon name="close" color="#fff" />
        </Pressable>
        <View style={{ flex: 1, gap: 6 }}>
          <PosePicker pose={pose} onChange={setPose} />
          <Text style={[caption, styles.hint]}>{photoCopy.poseHint[pose]}</Text>
          {noFront ? <Text style={[caption, styles.hint]}>{photoCopy.noFront}</Text> : null}
        </View>
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, styles.hint]}>
            {photoCopy.saveFailed}
          </Text>
        ) : null}
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={photoCopy.outline}
            accessibilityState={{ checked: outline, disabled: !last }}
            disabled={!last}
            onPress={() => setOutline((o) => !o)}
            style={[styles.round, { backgroundColor: 'rgba(0,0,0,0.5)', opacity: last ? 1 : 0.4 }]}
            testID="body-capture-outline"
          >
            <Icon name={outline ? 'layers' : 'layers_clear'} color="#fff" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={photoCopy.shutter}
            accessibilityState={{ disabled: camera !== 'ready' || busy, busy }}
            disabled={camera !== 'ready' || busy}
            onPress={() => void shoot()}
            style={[styles.shutter, { borderColor: '#fff', opacity: camera === 'ready' ? 1 : 0.4 }]}
            testID="body-capture-shutter"
          >
            {busy ? <ActivityIndicator color="#fff" /> : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={photoCopy.flip}
            disabled={camera !== 'ready' || noFront}
            onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
            style={[styles.round, { backgroundColor: 'rgba(0,0,0,0.5)' }]}
          >
            <Icon name="cameraswitch" color="#fff" />
          </Pressable>
        </View>
        {camera !== 'ready' && camera !== 'asking' ? <Button variant="secondary" title={photoCopy.close} onPress={() => router.back()} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  message: { flex: 1, padding: 24, alignItems: 'center' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 12 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 10, paddingHorizontal: 16, alignItems: 'center' },
  hint: { color: '#fff', textAlign: 'center', alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: radii.md, paddingHorizontal: 10, paddingVertical: 4 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', paddingHorizontal: 24 },
  round: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
});
