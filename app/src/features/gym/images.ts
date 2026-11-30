/**
 * Exercise drawings, keyed by the library's imageId (@nokaru/shared EXERCISE_LIBRARY). The one
 * lookup the app uses: everything comes from assets/exercises (images.json says which drawing
 * shows which imageIds, its two frames and its source; index.ts is generated from it). Replacing
 * the drawing set later means replacing those files only. An imageId without a drawing shows the
 * neutral placeholder.
 *
 * The current set is Everkinetic's (CC BY-SA 4.0), placeholders the owner approved: separate
 * files, unmodified except for format, on a white card (their backgrounds are white). A WebP frame
 * is an Image; an SVG frame is its component generated at build time (scripts/exercise-drawings.js,
 * Svg/G/Path only: the app never parses SVG markup, SEC-038).
 */
import type { ComponentType } from 'react';
import type { ImageSourcePropType } from 'react-native';

import { EXERCISE_IMAGE_FILES } from '../../../assets/exercises';
import IMAGES from '../../../assets/exercises/images.json';
import { DRAWINGS, type DrawingSize } from './drawings';

export interface ImageRow {
  id: string;
  title: string;
  imageIds: string[];
  /** Start and end of the move, file names in assets/exercises. */
  frames: string[];
  source: string;
  sourceUrl: string[];
  author: string;
  license: string;
  licenseUrl: string;
  /** false, or how the file differs from the source (a format conversion), without "otherwise unmodified". */
  modified: string | false;
  aiAssisted: boolean;
}

/** One frame: a bundled image, or a generated drawing component. */
export type Frame = { kind: 'image'; source: ImageSourcePropType } | { kind: 'drawing'; Drawing: ComponentType<DrawingSize> };

export interface ExerciseFrames {
  start: Frame;
  end: Frame;
}

function frameOf(file: string): Frame | null {
  if (file.endsWith('.svg')) {
    const Drawing = DRAWINGS[file];
    return Drawing ? { kind: 'drawing', Drawing } : null;
  }
  const source = EXERCISE_IMAGE_FILES[file];
  return source ? { kind: 'image', source } : null;
}

export const IMAGE_ROWS: readonly ImageRow[] = (IMAGES as { images: ImageRow[] }).images;

function bundled(): Readonly<Record<string, ExerciseFrames>> {
  const map: Record<string, ExerciseFrames> = {};
  for (const row of IMAGE_ROWS) {
    const [a, b] = row.frames.map(frameOf);
    if (!a || !b) continue;
    for (const id of row.imageIds) map[id] = { start: a, end: b };
  }
  return Object.freeze(map);
}

const BUNDLED = bundled();
let override: Readonly<Record<string, ExerciseFrames>> | null = null;

/** The drawing's two frames for an imageId, or null when there is none (show the placeholder). */
export function exerciseFrames(imageId: string): ExerciseFrames | null {
  const map = override ?? BUNDLED;
  return Object.prototype.hasOwnProperty.call(map, imageId) ? map[imageId] : null;
}

/** The start frame's image source when it is a bundled image (not a generated drawing), else null. */
export function imageSourceFor(imageId: string): ImageSourcePropType | null {
  const start = exerciseFrames(imageId)?.start;
  return start?.kind === 'image' ? start.source : null;
}

const LICENCE_NAMES: Record<string, string> = { 'CC-BY-SA-4.0': 'CC BY-SA 4.0', 'CC0-1.0': 'CC0 1.0' };

/** The credit lines for Settings › Open-source licences, one per source and licence. */
export function imageCredits(): string[] {
  const seen = new Map<string, ImageRow[]>();
  for (const row of IMAGE_ROWS) {
    const key = `${row.source}|${row.license}`;
    seen.set(key, [...(seen.get(key) ?? []), row]);
  }
  return [...seen.values()].map((rows) => {
    const r = rows[0];
    const modified = [...new Set(rows.map((x) => x.modified).filter((m): m is string => !!m))];
    const note = modified.length ? ` ${modified.join('; ')}; otherwise unmodified.` : ' Unmodified.';
    const repo = r.sourceUrl[0]?.match(/^https:\/\/github\.com\/[^/]+\/[^/]+/)?.[0] ?? r.sourceUrl[0];
    return `Exercise drawings from ${r.author}, ${repo}, licensed ${LICENCE_NAMES[r.license] ?? r.license}: ${r.licenseUrl}.${note}`;
  });
}

/**
 * Tests only: replace the bundled drawings (a single source is used for both frames, or give
 * both); null restores the bundled set.
 */
export function setImageSourcesForTests(
  map: Record<string, ImageSourcePropType | { start: ImageSourcePropType; end: ImageSourcePropType }> | null,
): void {
  if (process.env.NODE_ENV !== 'test') return;
  const image = (source: ImageSourcePropType): Frame => ({ kind: 'image', source });
  override = map
    ? Object.fromEntries(
        Object.entries(map).map(([k, v]) => [
          k,
          v && typeof v === 'object' && 'start' in v && 'end' in v
            ? { start: image(v.start as ImageSourcePropType), end: image(v.end as ImageSourcePropType) }
            : { start: image(v as ImageSourcePropType), end: image(v as ImageSourcePropType) },
        ]),
      )
    : null;
}
