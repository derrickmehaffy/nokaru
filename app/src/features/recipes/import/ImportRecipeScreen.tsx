/**
 * Import a recipe from a photo (recipe import design): route `/recipe/import`. Take or choose one
 * photo; it's read by the server (never kept), and New recipe opens filled in with what was read,
 * for the user to check and save. Online only: there'd be nothing to check offline.
 */
import { useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { pickLabelPhoto, prepareLabelPhoto, type LabelPhotoSource } from '@/features/meal/labelPhoto';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { IMPORT_COPY } from './copy';
import { setRecipePrefill } from './prefill';
import { prefillOf, readRecipePhoto } from './read';
import { useRecipeImportOn } from './use';

type Stage = { kind: 'start'; message: string | null; notRecipe?: boolean } | { kind: 'reading' };

export function ImportRecipeScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const on = useRecipeImportOn();
  const offline = useNetwork((s) => s.online === false);
  const [stage, setStage] = useState<Stage>({ kind: 'start', message: null });
  const inFlight = useRef<AbortController | null>(null);

  const say = (message: string, notRecipe?: boolean) => {
    setStage({ kind: 'start', message, ...(notRecipe ? { notRecipe } : {}) });
    AccessibilityInfo.announceForAccessibility(message);
  };

  const take = async (source: LabelPhotoSource) => {
    if (inFlight.current) return;
    if (offline) return say(IMPORT_COPY.offline);
    const controller = new AbortController();
    inFlight.current = controller;
    const picked = await pickLabelPhoto(source);
    if (!picked.ok) {
      inFlight.current = null;
      if (picked.reason === 'denied') say(IMPORT_COPY.denied);
      else if (picked.reason === 'failed') say(IMPORT_COPY.pickFailed);
      return;
    }
    setStage({ kind: 'reading' });
    AccessibilityInfo.announceForAccessibility(IMPORT_COPY.reading);
    let jpeg: Uint8Array;
    try {
      // Deletes the picker's and the resize's files, read or not
      jpeg = await prepareLabelPhoto(picked);
    } catch {
      inFlight.current = null;
      return say(IMPORT_COPY.pickFailed);
    }
    const result = await readRecipePhoto(jpeg, controller.signal);
    if (controller.signal.aborted || inFlight.current !== controller) return;
    inFlight.current = null;
    if (!result.ok) return say(result.message, result.notRecipe);
    setRecipePrefill(prefillOf(result.read));
    router.replace('/recipe/new' as Href);
  };

  const cancel = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setStage({ kind: 'start', message: null });
  };

  if (!on) {
    return (
      <View testID="recipe-import" style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title={IMPORT_COPY.title} back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>{IMPORT_COPY.unavailable}</Text>
      </View>
    );
  }

  return (
    <View testID="recipe-import" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={IMPORT_COPY.title} back />
      <ScrollView contentContainerStyle={styles.content}>
        {stage.kind === 'reading' ? (
          <View style={styles.reading} accessibilityLiveRegion="polite">
            <ActivityIndicator color={t.accent} />
            <Text style={[body, { color: t.text }]}>{IMPORT_COPY.reading}</Text>
            <Button variant="secondary" title={IMPORT_COPY.cancel} onPress={cancel} />
          </View>
        ) : (
          <>
            <Text style={[caption, { color: t.muted }]}>{offline ? IMPORT_COPY.offline : IMPORT_COPY.hint}</Text>
            {stage.message && !(offline && stage.message === IMPORT_COPY.offline) ? (
              <Text testID="recipe-import-message" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
                {stage.message}
              </Text>
            ) : null}
            <Button icon="photo_camera" title={IMPORT_COPY.camera} disabled={offline} onPress={() => void take('camera')} />
            <Button variant="secondary" icon="photo_library" title={IMPORT_COPY.library} disabled={offline} onPress={() => void take('library')} />
            {stage.message ? <Button variant="secondary" title={IMPORT_COPY.typeInstead} onPress={() => router.replace('/recipe/new' as Href)} /> : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  reading: { gap: 12, alignItems: 'stretch', paddingVertical: 24 },
});
