/**
 * Local Expo module (Android only): music buttons on the gym screens (media controls level 1).
 * One function, `send`, presses a media key for whichever app is playing. No permission, nothing
 * read: there is no track and no play state. Where the native module isn't linked (jest, iOS, web,
 * an old dev client) `send` does nothing and returns false. It never throws.
 */
import { requireOptionalNativeModule } from 'expo';

export type MediaKey = 'playPause' | 'next' | 'previous';

export interface NokaruMediaKeysModule {
  /** One press of `key`. False when nothing was sent. */
  send(key: MediaKey): boolean;
}

const native = requireOptionalNativeModule<NokaruMediaKeysModule>('NokaruMediaKeys');

/** Press `key` for the app that's playing. False when nothing was sent; never throws. */
export function send(key: MediaKey): boolean {
  if (!native) return false;
  try {
    return native.send(key) === true;
  } catch {
    return false;
  }
}
