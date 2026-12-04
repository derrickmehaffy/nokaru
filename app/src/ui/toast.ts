/**
 * How long a toast with an action (Undo, Change) stays up, across the app: Today's Undo toasts
 * and every gym and gyms toast with an action. One value (the owner's UX fixes, PM 2026-12-04):
 * 6 s, and Today's 5 s, were short for someone who has just pulled the phone out at the gym or
 * mid-meal. A screen reader keeps it longer (see each toast).
 */
export const UNDO_TOAST_MS = 10_000;
