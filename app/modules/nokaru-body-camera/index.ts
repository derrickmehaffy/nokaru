/**
 * Local Expo module (Android only) for progress photos (P10 PR B): an in-app CameraX capture view
 * and the private photos folder (`noBackupFilesDir/body`). See BodyCameraModule.kt and
 * BodyCameraView.kt for what they guarantee (Security C1–C6). Null where the native module isn't
 * linked (jest, iOS, web, an older dev client): the app then offers the gallery picker only.
 */
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { ViewProps } from 'react-native';

export type BodyCameraError = 'not_ready' | 'failed' | 'not_allowed' | 'too_big';

export interface NokaruBodyCameraModule {
  /** The photos folder as a `file://` URI (no trailing slash). */
  photosUri(): string;
  /** Moves a re-encoded photo from the app's cache into the folder; the source is always deleted. */
  keep(src: string): Promise<{ name: string } | { error: BodyCameraError }>;
  /** Deletes one photo by name (32 hex digits + `.jpg`). */
  remove(name: string): boolean;
  /** The photo names on this phone. */
  names(): string[];
  /** Deletes every photo and any capture left in the cache; answers how many photos. */
  clear(): number;
}

export interface BodyCameraViewRef {
  /** A still in the app's cache, or an error. Never rejects. */
  takePhoto(): Promise<{ uri: string; width: number; height: number } | { error: BodyCameraError }>;
}

export interface BodyCameraViewProps extends ViewProps {
  facing?: 'back' | 'front';
  onReady?: (e: { nativeEvent: { facing: 'back' | 'front' } }) => void;
  onCameraError?: (e: { nativeEvent: { error: 'unavailable' | 'no_camera' } }) => void;
  ref?: Ref<BodyCameraViewRef>;
}

const BodyCamera = requireOptionalNativeModule<NokaruBodyCameraModule>('NokaruBodyCamera');

export default BodyCamera;

/** The capture view; null without the native module. */
export const BodyCameraView: ComponentType<BodyCameraViewProps> | null = BodyCamera ? requireNativeView<BodyCameraViewProps>('NokaruBodyCamera') : null;
