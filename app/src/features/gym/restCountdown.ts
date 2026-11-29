/**
 * The ongoing rest countdown notification (local module modules/nokaru-rest-countdown).
 * Shown only while the app is backgrounded during rest; GymDayScreen owns the lifecycle.
 * A no-op wherever the native module isn't linked (jest, iOS, web, an older dev client),
 * and every call fails soft.
 */
import { Platform } from 'react-native';

import RestCountdown from '../../../modules/nokaru-rest-countdown';

const native = Platform.OS === 'android' && process.env.NODE_ENV !== 'test' ? RestCountdown : null;

export function showRestCountdown(endAt: number, title: string, body: string): void {
  if (!native || endAt <= Date.now()) return;
  try {
    native.show(endAt, title, body);
  } catch {
    // ignore
  }
}

export function clearRestCountdown(): void {
  if (!native) return;
  try {
    native.clear();
  } catch {
    // ignore
  }
}
