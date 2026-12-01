import { useEffect, useState } from 'react';
import { Image, StyleSheet } from 'react-native';

import { authorizedImage } from '@/api/client';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';

/** At most this many bytes of thumbnail are kept in memory (the server's are about 30–50 KB). */
export const MAX_THUMBNAIL_BYTES = 1_000_000;

const base64Of = (bytes: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};

/**
 * Fetches a meal's thumbnail into memory, as a data URI. Never through the image loader's own
 * network fetch: that keeps a disk cache which would outlive a sign-out or wipe (security on
 * #316). Null when there is no photo, no token, or the answer isn't a JPEG of a sane size.
 */
export async function loadThumbnail(documentId: string, signal?: AbortSignal): Promise<string | null> {
  const source = await authorizedImage(`/api/meal-entries/${encodeURIComponent(documentId)}/photo`);
  if (!source) return null;
  try {
    // Not kept by the HTTP layer either: the route says `private, max-age=86400`, which would
    // otherwise let a response cache hold the photo past a sign-out
    const res = await fetch(source.uri, {
      headers: { ...source.headers, 'Cache-Control': 'no-store' },
      cache: 'no-store',
      signal,
      credentials: 'omit',
    });
    // Never an answer from anywhere else: the route doesn't redirect, so a moved URL is refused
    if (res.url && res.url !== source.uri) return null;
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/jpeg')) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_THUMBNAIL_BYTES) return null;
    return `data:image/jpeg;base64,${base64Of(bytes)}`;
  } catch {
    return null; // offline, aborted: no photo shown
  }
}

/**
 * A meal's own 512 px photo (docs/contracts/photo.md, Thumbnails), from the owner-only
 * `GET /api/meal-entries/:documentId/photo` with the Bearer header, held in memory only.
 * Shown only when the server says it has one; a failed load shows nothing.
 */
export function MealThumbnail({ documentId }: { documentId: string }) {
  const { t } = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadThumbnail(documentId, controller.signal).then((u) => {
      if (!controller.signal.aborted) setUri(u);
    });
    return () => controller.abort();
  }, [documentId]);
  if (!uri) return null;
  return (
    <Image
      testID="meal-thumbnail"
      accessibilityRole="image"
      accessibilityLabel="The photo of this meal"
      source={{ uri }}
      resizeMode="cover"
      style={[styles.photo, { backgroundColor: t.surface2 }]}
    />
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radii.lg },
});
