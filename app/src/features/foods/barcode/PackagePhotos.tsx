/**
 * "Add from photos" on a barcode miss (package-photos.md, #952): the nutrition panel first, then the
 * front of the pack or Skip, then one read. A good read fills the My food form (with the barcode and
 * the fields to check) for the user to save; nothing is saved here. Shown only with app-config
 * `packagePhoto`, and online (a read needs the network; it's never queued, §1).
 */
import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { discardCachedPhoto, pickLabelPhoto, type LabelPhotoSource } from '@/features/meal/labelPhoto';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption } from '@/theme/type';

import { setFoodPrefill } from '../prefill';
import { preparePackagePhotos, readPackagePhotos } from './packagePhoto';

export const PACKAGE_COPY = {
  intro: 'Add it from photos instead: the nutrition panel, then the front of the pack if you like.',
  panelCamera: 'Photograph the nutrition panel',
  panelLibrary: 'Choose a photo of the panel',
  frontAsk: 'Now the front of the pack, for the name and brand. Optional.',
  frontCamera: 'Photograph the front',
  frontLibrary: 'Choose a photo of the front',
  skip: 'Skip',
  reading: 'Reading the photos…',
  offline: 'Reading photos needs a connection.',
  denied: 'Camera access is off. Turn it on in settings, or choose a photo.',
  failed: "Couldn't take that photo. Try again.",
} as const;

type Photo = { uri: string; width: number; height: number };
type Step = 'panel' | 'front' | 'reading';

export function PackagePhotos({ barcode }: { barcode: string }) {
  const { t } = useTheme();
  const router = useRouter();
  const offline = useNetwork((s) => s.online === false);
  const [step, setStep] = useState<Step>('panel');
  const [message, setMessage] = useState<string | null>(null);
  const panel = useRef<Photo | null>(null);

  const pick = async (source: LabelPhotoSource): Promise<Photo | null> => {
    setMessage(null);
    const p = await pickLabelPhoto(source);
    if (p.ok) return { uri: p.uri, width: p.width, height: p.height };
    if (p.reason === 'denied') setMessage(PACKAGE_COPY.denied);
    if (p.reason === 'failed') setMessage(PACKAGE_COPY.failed);
    return null;
  };

  const takePanel = async (source: LabelPhotoSource) => {
    const p = await pick(source);
    if (!p) return;
    panel.current = p;
    setStep('front');
  };

  const read = async (front: Photo | null) => {
    const p = panel.current;
    if (!p) return;
    panel.current = null;
    setStep('reading');
    try {
      const photos = await preparePackagePhotos(p, front);
      const r = await readPackagePhotos(photos, barcode);
      if (!r.ok) {
        setMessage(r.message);
        setStep('panel');
        return;
      }
      setFoodPrefill(r.read.draft, { check: r.read.check, note: r.read.note });
      router.replace('/foods/new' as Href);
    } catch {
      // preparePackagePhotos deleted the files; nothing is logged here (never the photos)
      setMessage(PACKAGE_COPY.failed);
      setStep('panel');
    }
  };

  const takeFront = async (source: LabelPhotoSource) => {
    const f = await pick(source);
    if (f) void read(f);
  };
  const skipFront = () => void read(null);
  // Leaving before the read: the panel photo is deleted, as every label photo is
  const cancelFront = () => {
    discardCachedPhoto(panel.current?.uri);
    panel.current = null;
    setStep('panel');
  };

  return (
    <View testID="package-photos" style={styles.wrap}>
      {step === 'reading' ? (
        <View testID="package-reading" style={styles.reading}>
          <ActivityIndicator color={t.accent} />
          <Text style={[body, { color: t.text, flex: 1 }]}>{PACKAGE_COPY.reading}</Text>
        </View>
      ) : step === 'front' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
            {PACKAGE_COPY.frontAsk}
          </Text>
          <Button title={PACKAGE_COPY.frontCamera} disabled={offline} onPress={() => void takeFront('camera')} />
          <Button variant="secondary" title={PACKAGE_COPY.frontLibrary} disabled={offline} onPress={() => void takeFront('library')} />
          <Button variant="plain" title={PACKAGE_COPY.skip} disabled={offline} onPress={skipFront} />
          <Button variant="plain" title="Back" onPress={cancelFront} />
        </>
      ) : (
        <>
          <Text style={[body, { color: t.text }]}>{PACKAGE_COPY.intro}</Text>
          <Button title={PACKAGE_COPY.panelCamera} disabled={offline} onPress={() => void takePanel('camera')} />
          <Button variant="secondary" title={PACKAGE_COPY.panelLibrary} disabled={offline} onPress={() => void takePanel('library')} />
          {offline ? <Text style={[caption, { color: t.muted }]}>{PACKAGE_COPY.offline}</Text> : null}
        </>
      )}
      {message ? (
        <Text testID="package-message" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
});
