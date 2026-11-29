import { create } from 'zustand';

export type SessionRole = 'Pending' | 'Member' | null;

export interface SessionState {
  /** A request got 401: the token is invalid/expired. Outbox ops are kept. */
  expired: boolean;
  /** Role from GET /api/me. Sync only runs for 'Member' (Pending gets 403 on collections). */
  role: SessionRole;
  setExpired: (expired: boolean) => void;
  setRole: (role: SessionRole) => void;
}

// In-memory only (not persisted): rebuilt from /api/me on every launch.
export const useSession = create<SessionState>()((set) => ({
  expired: false,
  role: null,
  setExpired: (expired) => set({ expired }),
  setRole: (role) => set({ role }),
}));
