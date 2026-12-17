/**
 * The Move area's data: the user's sessions, gyms, kept lifts and activities as the server holds
 * them, worked into what the hub, the live workout and the library read (the next session's number,
 * the gym, last time per lift), and the in-progress draft kept in localStorage.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isCatalogLift, type WeightUnit } from '@nokaru/shared/gym';
import type { ActivitySession, Gym, KeptLift, WorkoutSession } from '@nokaru/shared/schemas';
import { useAppConfig, useLoadState, useMe, useRows, useSession, uuid } from '../../data/store';
import { nextPlanDay } from '@nokaru/shared/gym/plans';
import { usePlans } from '../../data/plans/mockApi';
import type { TrainingPlan } from '../../data/plans/contract';
import { clearDraft, createDraft, createPlanDraft, loadDraft, saveDraft, type GymDraft } from './draft';
import { lastUsedBySlot, lastWeights, nextSequenceNo, pickGym, planSessionNumbering, planSessionsDone, type GymRow, type SessionRow } from './rules';

export type KeptRow = KeptLift & { documentId: string; updatedAt: string };
export type ActivityRow = ActivitySession & { documentId: string; updatedAt: string };

const COLLECTIONS = ['workout-sessions', 'gyms', 'kept-lifts', 'activity-sessions'] as const;

export function useMoveData() {
  const sessions = useRows<WorkoutSession>('workout-sessions') as SessionRow[];
  const gyms = useRows<Gym>('gyms') as GymRow[];
  const keptRows = useRows<KeptLift>('kept-lifts') as KeptRow[];
  const activities = useRows<ActivitySession>('activity-sessions') as ActivityRow[];
  const me = useMe().data;
  const config = useAppConfig();
  const { today } = useSession();
  const load = useLoadState(COLLECTIONS);
  const liftLibrary = config.liftLibrary === true;
  const effortOn = config.sessionEffort === true;
  const defaultUnit: WeightUnit = me?.profile?.units === 'imperial' ? 'lb' : 'kg';
  const userId = me?.user?.documentId ?? null;
  const nextSeq = useMemo(() => nextSequenceNo(sessions, config.gymRepeats === true), [sessions, config.gymRepeats]);
  const defaultGym = useMemo(() => pickGym(gyms, sessions), [gyms, sessions]);
  // training-plans.md §7: the active custom plan runs from the next Start, once the server has the session fields.
  const plans = usePlans();
  const activePlan: TrainingPlan | null = config.trainingPlans === true ? ((plans.data ?? []).find((p) => p.active && !p.deletedAt) ?? null) : null;
  const planNext = useMemo(() => {
    if (!activePlan) return null;
    const n = planSessionsDone(sessions, activePlan.documentId);
    return { ...nextPlanDay(activePlan, n), n, ...planSessionNumbering(sessions) };
  }, [activePlan, sessions]);
  /** Kept lifts a session appends, oldest kept first; catalogue ids only (keptLifts.ts liveKeptLifts). */
  const kept = useMemo(
    () => (liftLibrary ? [...keptRows].filter((r) => isCatalogLift(r.exerciseId)).sort((a, b) => (a.addedAt < b.addedAt ? -1 : a.addedAt > b.addedAt ? 1 : 0)) : []),
    [keptRows, liftLibrary],
  );
  return { sessions, gyms, keptRows, kept, activities, me, config, today, load, liftLibrary, effortOn, defaultUnit, userId, nextSeq, defaultGym, activePlan, planNext };
}

export type MoveData = ReturnType<typeof useMoveData>;

/** The next session as Start would build it, for a gym (in memory: preview.ts previewPlan). */
export function buildDraft(m: MoveData, gym: GymRow | null, clientId: string): GymDraft {
  const gymId = gym?.documentId ?? null;
  if (m.activePlan && m.planNext) {
    return createPlanDraft({
      clientId,
      sequenceNo: m.planNext.sequenceNo,
      planWeek: m.planNext.planWeek,
      localDate: m.today,
      now: Date.now(),
      gym,
      last: lastWeights(m.sessions, gymId),
      kept: m.kept.map((k) => k.exerciseId),
      defaultUnit: m.defaultUnit,
      plan: m.activePlan,
      day: m.planNext.day,
      week: m.planNext.week,
      beyondPlan: m.planNext.beyondPlan,
    });
  }
  return createDraft({
    clientId,
    sequenceNo: m.nextSeq,
    localDate: m.today,
    now: Date.now(),
    gym,
    lastUsed: lastUsedBySlot(m.sessions, gymId),
    last: lastWeights(m.sessions, gymId),
    kept: m.kept.map((k) => k.exerciseId),
    defaultUnit: m.defaultUnit,
  });
}

/**
 * The in-progress session, saved to localStorage on every change (per account) and followed across
 * tabs. `null` with none open. A draft whose session the server already has (saved in another tab)
 * is dropped.
 */
export function useGymDraft(m: MoveData) {
  const userId = m.userId;
  const [draft, setDraftState] = useState<GymDraft | null>(() => (userId ? loadDraft(userId) : null));
  useEffect(() => {
    if (userId) setDraftState(loadDraft(userId));
  }, [userId]);
  useEffect(() => {
    if (!userId) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.endsWith(userId)) setDraftState(loadDraft(userId));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [userId]);
  const saved = draft ? m.sessions.some((s) => s.clientId === draft.clientId) : false;
  useEffect(() => {
    if (saved && userId) {
      clearDraft(userId);
      setDraftState(null);
    }
  }, [saved, userId]);

  const setDraft = useCallback(
    (f: GymDraft | null | ((d: GymDraft) => GymDraft)) => {
      setDraftState((cur) => {
        const next = typeof f === 'function' ? (cur ? f(cur) : cur) : f;
        if (userId) {
          if (next) saveDraft(userId, next);
          else clearDraft(userId);
        }
        return next;
      });
    },
    [userId],
  );

  const start = useCallback(
    (gym: GymRow | null) => {
      const d = buildDraft(m, gym, uuid());
      setDraft(d);
      return d;
    },
    [m, setDraft],
  );
  return { draft: saved ? null : draft, setDraft, start };
}

/** A clock that ticks while `on` (twice a second), for rest and cardio countdowns. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [on]);
  return on ? now : Date.now();
}

/** Whether the viewport is phone-sized (< 600 px, the shell's bottom-tab width). */
export function usePhone(): boolean {
  const q = '(max-width: 599px)';
  const [phone, setPhone] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/** m:ss for a millisecond count, rounded up. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
