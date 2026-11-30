import * as Clipboard from 'expo-clipboard';

/**
 * Copies a secret (the setup key, the backup codes) marked sensitive: on Android 13+ the
 * clipboard preview and keyboards don't show it; on iOS it stays on this device.
 */
export function copySensitive(text: string): Promise<boolean> {
  return Clipboard.setStringAsync(text, { android: { isSensitive: true }, ios: { localOnly: true } });
}
