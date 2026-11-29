/**
 * Bundled exercise images, keyed by the library's imageId (@nokaru/shared EXERCISE_LIBRARY).
 * Empty for now: every exercise shows the neutral placeholder until the images are made (owner
 * decision, research note 17-exercise-images). Adding one is a `require` here, plus its row in
 * assets/exercises/images.json (source, licence, how it was made).
 */
import type { ImageSourcePropType } from 'react-native';

export const IMAGE_SOURCES: Readonly<Record<string, ImageSourcePropType>> = Object.freeze({});

let override: Readonly<Record<string, ImageSourcePropType>> | null = null;

/** The bundled image for an imageId, or null when there is none yet (show the placeholder). */
export function imageSourceFor(imageId: string): ImageSourcePropType | null {
  const map = override ?? IMAGE_SOURCES;
  return Object.prototype.hasOwnProperty.call(map, imageId) ? map[imageId] : null;
}

/** Tests only: replace the bundled map; null restores IMAGE_SOURCES. */
export function setImageSourcesForTests(map: Record<string, ImageSourcePropType> | null): void {
  if (process.env.NODE_ENV !== 'test') return;
  override = map;
}
