/**
 * The eating-disorder setting (profile.md `eatingDisorderSafe`, food-ideas.md Q2, decided by the
 * owner 2026-12-03): while it's on, the app hides every food suggestion that could feed restriction:
 * - `tasteProfile`: the taste profile form and anything built from it;
 * - `betterOrders`: the "better order" cards on takeout usuals;
 * - `fastingLine`: any eating-window or "first and last meal" line.
 *
 * None of these exist yet. Each one mounts behind {@link FoodIdea} (or checks
 * {@link useFoodIdeaShown}) so the setting covers it from its first build; foodIdeas.test.tsx keeps
 * the list honest.
 *
 * The setting is read from the profile as this device knows it (a pending change on top), so it
 * applies at once and offline. An older server never sends the field: then nothing is hidden, and
 * Settings doesn't offer the switch (app-config `eatingDisorderSafe`).
 *
 * Never on the Claude connector (Security's build notes on #575): the app sends it only in the
 * profile PUT; foodIdeasGuard.test.ts keeps it out of every other file.
 */
import type { ReactNode } from 'react';

import { useProfile } from '@/state/profile';

export type FoodIdeaKind = 'tasteProfile' | 'betterOrders' | 'fastingLine';
export const FOOD_IDEAS: readonly FoodIdeaKind[] = ['tasteProfile', 'betterOrders', 'fastingLine'];

/** Whether the profile turned food suggestions off: only a literal `true` hides them. */
export const foodIdeasHidden = (profile: { eatingDisorderSafe?: unknown } | null | undefined): boolean =>
  profile?.eatingDisorderSafe === true;

/**
 * Whether this food suggestion may show. Every kind follows the one setting today; the kind is
 * taken so each surface names itself and a later rule can differ per kind.
 */
export function useFoodIdeaShown(_kind: FoodIdeaKind): boolean {
  return !useProfile((s) => foodIdeasHidden(s.profile));
}

/** Renders its children only while this food suggestion may show. */
export function FoodIdea({ kind, children }: { kind: FoodIdeaKind; children: ReactNode }) {
  return useFoodIdeaShown(kind) ? <>{children}</> : null;
}
