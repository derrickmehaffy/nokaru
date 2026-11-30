/**
 * Local Expo module (Android only): sets or clears FLAG_SECURE on the current activity's window.
 * No callbacks, listeners or permissions. Null where the native module isn't linked (jest, iOS,
 * web, an old dev client): use src/features/security/secureScreen.ts.
 */
import { requireOptionalNativeModule } from 'expo';

export interface NokaruFlagSecureModule {
  /** Adds FLAG_SECURE (true) or clears it (false). Does nothing without an activity. */
  setSecure(on: boolean): void;
}

export default requireOptionalNativeModule<NokaruFlagSecureModule>('NokaruFlagSecure');
