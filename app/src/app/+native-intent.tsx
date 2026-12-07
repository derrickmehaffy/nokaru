import { launchPath } from '@/features/widget/launchOnce';

/**
 * expo-router's hook for links from outside the app. Only one change: the launch link's one-shot
 * params (Today's focus, the widget's action) count once per launch intent, so an activity
 * recreate (font size, dark mode, display size) doesn't focus Today again
 * (features/widget/launchOnce.ts). Every other link passes unchanged.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  try {
    return launchPath(path, initial);
  } catch {
    return path;
  }
}
