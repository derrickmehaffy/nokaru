/**
 * One time for a toast with an action, app-wide (the owner's UX fixes): Today's Undo and the gym
 * toasts read the same 10 s.
 */
import { UNDO_MS } from '@/features/today/UndoToast';
import { UNDO_TOAST_MS as GYMS_UNDO_TOAST_MS } from '@/features/gyms/notice';

import { UNDO_TOAST_MS } from '../toast';

it('a toast with an action stays 10 s, on Today and at the gym', () => {
  expect(UNDO_TOAST_MS).toBe(10_000);
  expect(UNDO_MS).toBe(UNDO_TOAST_MS);
  expect(GYMS_UNDO_TOAST_MS).toBe(UNDO_TOAST_MS);
});
