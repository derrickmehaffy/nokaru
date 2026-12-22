/**
 * The "left today" widget's snapshot (#951): the one number it may show, in the kv store. The
 * headless widget task can't read the database, so the app writes `widget.left` whenever Today's
 * numbers change: the date and the protein and calories left, numbers only (no meals, no names).
 * The widget shows a number only when the snapshot is for today in the phone's zone, so yesterday's
 * number never lingers. With the eating-disorder setting on, nothing is written and the snapshot is
 * cleared. Sign-out and every wipe clear it (resetWidgetForSignOut). Never logged.
 */
import Storage from 'expo-sqlite/kv-store';

export const LEFT_KEY = 'widget.left';
export const LEFT_CHOICE_PREFIX = 'widget.left.choice.';

export type LeftChoice = 'protein' | 'kcal';

export interface LeftSnapshot {
  /** The phone's local date the numbers are for, `YYYY-MM-DD`. */
  date: string;
  proteinLeftG: number;
  kcalLeft: number;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null);

/** What's left of each target after what's eaten (never below 0), or null without targets. */
export function leftFor(eaten: { calories: number; proteinG: number }, targets: { calories: number; proteinG: number } | null): Omit<LeftSnapshot, 'date'> | null {
  if (!targets) return null;
  return { proteinLeftG: Math.max(0, Math.round(targets.proteinG - eaten.proteinG)), kcalLeft: Math.max(0, Math.round(targets.calories - eaten.calories)) };
}

export function readLeftSnapshot(): LeftSnapshot | null {
  try {
    const raw = Storage.getItemSync(LEFT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Record<string, unknown>;
    const proteinLeftG = whole(v.proteinLeftG);
    const kcalLeft = whole(v.kcalLeft);
    if (typeof v.date !== 'string' || !DATE.test(v.date) || proteinLeftG == null || kcalLeft == null) return null;
    return { date: v.date, proteinLeftG, kcalLeft };
  } catch {
    return null;
  }
}

/** The snapshot's numbers when it is for `today`, else null (stale or missing). */
export const leftForToday = (today: string): LeftSnapshot | null => {
  const s = readLeftSnapshot();
  return s && s.date === today ? s : null;
};

/** Stores the snapshot (null clears it). Returns whether it changed, so callers redraw only then. */
export function writeLeftSnapshot(next: LeftSnapshot | null): boolean {
  const before = readLeftSnapshot();
  let stored: string | null = null;
  try {
    stored = Storage.getItemSync(LEFT_KEY);
  } catch {
    stored = null;
  }
  // Unchanged: no write, no redraw. A bad stored value reads as nothing, but is still cleared.
  const same = before?.date === next?.date && before?.proteinLeftG === next?.proteinLeftG && before?.kcalLeft === next?.kcalLeft;
  if (same && (next !== null || stored === null)) return false;
  try {
    if (next) Storage.setItemSync(LEFT_KEY, JSON.stringify(next));
    else Storage.removeItemSync(LEFT_KEY);
  } catch {
    // Kept as it was; the next change writes it again. Never logged (health numbers).
  }
  return true;
}

/** The number a placed widget shows, chosen when it was placed (null: not chosen yet). */
export function readLeftChoice(widgetId: number): LeftChoice | null {
  try {
    const v = Storage.getItemSync(`${LEFT_CHOICE_PREFIX}${widgetId}`);
    return v === 'protein' || v === 'kcal' ? v : null;
  } catch {
    return null;
  }
}

export function writeLeftChoice(widgetId: number, choice: LeftChoice | null): void {
  try {
    if (choice) Storage.setItemSync(`${LEFT_CHOICE_PREFIX}${widgetId}`, choice);
    else Storage.removeItemSync(`${LEFT_CHOICE_PREFIX}${widgetId}`);
  } catch {
    // The widget then asks again on its next draw ("Open Nokaru")
  }
}
