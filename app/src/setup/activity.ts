import type { ActivityLevel } from '@nokaru/shared';

/**
 * "Your usual day" (owner decision): stored as activityLevel for context only. The
 * starting target is ×1.2 whatever the answer (spec §10); week 4 adapts it. "Active"
 * keeps the earlier conservative mapping to 'moderate'. Setup step 1 and Settings › Profile.
 */
export const ACTIVITY: readonly { value: ActivityLevel; icon: string; title: string; sub: string }[] = [
  { value: 'sedentary', icon: 'chair', title: 'Mostly sitting', sub: 'At a desk, at home or driving' },
  { value: 'light', icon: 'directions_walk', title: 'On your feet some of the day', sub: 'Retail, teaching, walking meetings' },
  { value: 'moderate', icon: 'construction', title: 'Active', sub: 'Lifting or moving most of the day' },
];
