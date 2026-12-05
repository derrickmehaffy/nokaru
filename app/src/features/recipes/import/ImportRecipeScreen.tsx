/**
 * Import a recipe (docs/contracts/recipe-import.md): route `/recipe/import`.
 *
 * - From a photo (§2, `recipeImportPhoto`): take or choose one photo; it's read by the server and
 *   never kept.
 * - From a link (§5, `recipeImportUrl`): paste a web address; the server fetches and reads the page.
 *   The link lives only in this screen's state: never kept, logged or put in the hand-off.
 *
 * Either way New recipe opens filled in with what was read, for the user to check and save. Online
 * only: there'd be nothing to check offline (a typed link stays in its field to try again).
 */
import { useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/auth/ui/kit';
import { pickLabelPhoto, prepareLabelPhoto, type LabelPhotoSource } from '@/features/meal/labelPhoto';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, label } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { IMPORT_COPY } from './copy';
import { setRecipePrefill } from './prefill';
import { linkToSend, MAX_LINK, prefillOf, readRecipeLink, readRecipePhoto } from './read';
import { useRecipeImportPhotoOn, useRecipeImportUrlOn } from './use';

type Stage = { kind: 'start'; message: string | null } | { kind: 'reading'; what: 'photo' | 'link' };

export function ImportRecipeScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const photoOn = useRecipeImportPhotoOn();
  const linkOn = useRecipeImportUrlOn();
  const offline = useNetwork((s) => s.online === false);
  const [stage, setStage] = useState<Stage>({ kind: 'start', message: null });
  const [link, setLink] = useState('');
  const inFlight = useRef<AbortController | null>(null);

  // One offline note for whatever this screen offers; taps while offline repeat it, never add a second
  const offlineNote = photoOn && linkOn ? IMPORT_COPY.bothOffline : photoOn ? IMPORT_COPY.offline : IMPORT_COPY.linkOffline;

  const say = (message: string) => {
    setStage({ kind: 'start', message });
    AccessibilityInfo.announceForAccessibility(message);
  };

  const take = async (source: LabelPhotoSource) => {
    if (inFlight.current) return;
    if (offline) return say(offlineNote);
    const controller = new AbortController();
    inFlight.current = controller;
    const picked = await pickLabelPhoto(source);
    if (!picked.ok) {
      inFlight.current = null;
      if (picked.reason === 'denied') say(IMPORT_COPY.denied);
      else if (picked.reason === 'failed') say(IMPORT_COPY.pickFailed);
      return;
    }
    setStage({ kind: 'reading', what: 'photo' });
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
    if (!result.ok) return say(result.message);
    setRecipePrefill(prefillOf(result.read, IMPORT_COPY.fromPhoto));
    router.replace('/recipe/new' as Href);
  };

  const importLink = async () => {
    if (inFlight.current) return;
    if (offline) return say(offlineNote);
    const checked = linkToSend(link);
    if (!checked.ok) return say(checked.message);
    const controller = new AbortController();
    inFlight.current = controller;
    setStage({ kind: 'reading', what: 'link' });
    AccessibilityInfo.announceForAccessibility(IMPORT_COPY.linkReading);
    const result = await readRecipeLink(checked.url, controller.signal);
    if (controller.signal.aborted || inFlight.current !== controller) return;
    inFlight.current = null;
    if (!result.ok) return say(result.message);
    // Only the site goes on: the link itself is never kept (§5.7)
    setRecipePrefill(prefillOf(result.read, result.site ?? IMPORT_COPY.fromLink));
    router.replace('/recipe/new' as Href);
  };

  const cancel = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setStage({ kind: 'start', message: null });
  };

  if (!photoOn && !linkOn) {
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
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 16 + insets.bottom }]} keyboardShouldPersistTaps="handled">
        {stage.kind === 'reading' ? (
          <View style={styles.reading} accessibilityLiveRegion="polite">
            <ActivityIndicator color={t.accent} />
            <Text style={[body, { color: t.text }]}>{stage.what === 'link' ? IMPORT_COPY.linkReading : IMPORT_COPY.reading}</Text>
            <Button variant="secondary" title={IMPORT_COPY.cancel} onPress={cancel} />
          </View>
        ) : (
          <>
            {offline ? <Text style={[caption, { color: t.muted }]}>{offlineNote}</Text> : photoOn ? <Text style={[caption, { color: t.muted }]}>{IMPORT_COPY.hint}</Text> : null}
            {stage.message && !(offline && stage.message === offlineNote) ? (
              <Text testID="recipe-import-message" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
                {stage.message}
              </Text>
            ) : null}
            {photoOn ? (
              <>
                <Button icon="photo_camera" title={IMPORT_COPY.camera} disabled={offline} onPress={() => void take('camera')} />
                <Button variant="secondary" icon="photo_library" title={IMPORT_COPY.library} disabled={offline} onPress={() => void take('library')} />
              </>
            ) : null}
            {linkOn ? (
              <View style={styles.link}>
                <Text style={[label, { color: t.muted }]}>{IMPORT_COPY.linkLabel}</Text>
                <TextInput
                  testID="recipe-import-link"
                  value={link}
                  onChangeText={setLink}
                  placeholder={IMPORT_COPY.linkPlaceholder}
                  placeholderTextColor={t.muted}
                  accessibilityLabel={IMPORT_COPY.linkA11y}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  keyboardType="url"
                  inputMode="url"
                  returnKeyType="go"
                  maxLength={MAX_LINK}
                  onSubmitEditing={() => void importLink()}
                  style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }]}
                />
                <Text style={[caption, { color: t.muted }]}>{IMPORT_COPY.linkHint}</Text>
                <Button variant={photoOn ? 'secondary' : 'primary'} icon="link" title={IMPORT_COPY.linkImport} disabled={offline || link.trim() === ''} onPress={() => void importLink()} />
              </View>
            ) : null}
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
  link: { gap: 8, paddingTop: 8 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12, paddingVertical: 10, ...body },
});
