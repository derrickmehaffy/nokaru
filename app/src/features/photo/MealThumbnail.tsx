import { useEffect, useState } from 'react';
import { Image, StyleSheet } from 'react-native';

import { authorizedImage } from '@/api/client';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';

/**
 * A meal's own 512 px photo (docs/contracts/photo.md, Thumbnails): fetched from the owner-only
 * `GET /api/meal-entries/:documentId/photo` with the Bearer header, never cached as a file of ours.
 * Shown only when the server says it has one; a failed load (offline, 404) shows nothing.
 */
export function MealThumbnail({ documentId }: { documentId: string }) {
  const { t } = useTheme();
  const [source, setSource] = useState<{ uri: string; headers: Record<string, string> } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void authorizedImage(`/api/meal-entries/${encodeURIComponent(documentId)}/photo`).then((s) => {
      if (live) setSource(s);
    });
    return () => {
      live = false;
    };
  }, [documentId]);
  if (!source || failed) return null;
  return (
    <Image
      testID="meal-thumbnail"
      accessibilityRole="image"
      accessibilityLabel="The photo of this meal"
      source={source}
      resizeMode="cover"
      onError={() => setFailed(true)}
      style={[styles.photo, { backgroundColor: t.surface2 }]}
    />
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radii.lg },
});
