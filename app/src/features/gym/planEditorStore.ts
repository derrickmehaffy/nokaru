/**
 * The plan editor's open draft (training-plans.md §7a, #1002), shared by its plan and day screens.
 * In memory only: Cancel or leaving drops it, and nothing is written until Save (planEditor.ts
 * `saveDraft`, one write). The draft holds the user's text (plan, day names, notes): never logged.
 */
import { create } from 'zustand';

import type { EditorDraft } from './planEditor';

interface PlanEditorState {
  draft: EditorDraft | null;
  /** Opens a draft (an entry point's: a stored plan, a template copy or a blank plan). */
  open: (draft: EditorDraft) => void;
  /** Applies one edit (a planEditor.ts function) to the open draft. */
  update: (edit: (d: EditorDraft) => EditorDraft) => void;
  close: () => void;
}

export const usePlanEditor = create<PlanEditorState>((set) => ({
  draft: null,
  open: (draft) => set({ draft }),
  update: (edit) => set((s) => (s.draft ? { draft: edit(s.draft) } : s)),
  close: () => set({ draft: null }),
}));
