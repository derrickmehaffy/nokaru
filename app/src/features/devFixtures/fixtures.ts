/**
 * Developer fixtures for the cover-screen screenshots (CI, docs: shared notes
 * app-b-cover-screenshots-proposal.md; security conditions 5 and 6). __DEV__ ONLY: required lazily
 * inside `if (__DEV__)` (listen.ts, the root layout), so a release bundle has none of it.
 *
 * They set device-only state the server can't (the water goal and containers, a gym session in
 * progress with or without a rest running, the Claude access demo, a shifted clock) for a member
 * who has REALLY signed in. They never create, read, write or log a session or token: without a
 * signed-in member they refuse and change nothing. Server data (meals, weights, water drinks, steps,
 * check-in weeks) is seeded through the normal API instead.
 */
import { SLOTS } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { newClientId } from '@/data/ids';
import { useAuth } from '@/auth/state';
import { setClaudeDemo } from '@/features/claudeAccess/devDemo';
import { clearDraft, createDraft, restNextLabel, saveDraft, type GymDraft } from '@/features/gym/draft';
import type { SlotId } from '@/features/gym/library';
import { addContainer, setGoal } from '@/features/water/settings';
import { unitFor } from '@/features/water/units';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';

/** In every fixture build; the release-bundle check (scripts/check-release-bundle.sh) looks for it. */
export const FIXTURES_MARKER = 'nokaru-dev-fixtures-v1';

export type Scenario = 'clock' | 'water' | 'gym-active' | 'claude-demo' | 'reset';
export const SCENARIOS: readonly Scenario[] = ['clock', 'water', 'gym-active', 'claude-demo', 'reset'];

export type FixtureResult = { ok: true } | { ok: false; reason: 'not_dev' | 'not_member' | 'unknown_scenario' | 'bad_params' };

/** A real, signed-in member: the auth gate's state, the server's role, and a profile. Never the token. */
export function signedInMember(): boolean {
  return useAuth.getState().status === 'member' && useSession.getState().role === 'Member' && !useSession.getState().expired && !!useProfile.getState().profile;
}

const num = (v: string | undefined) => (v != null && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null);

/**
 * Applies one scenario. Params (all optional, strings from the link):
 * - clock: `at` (ISO): the app's clock runs from that moment (it still ticks, so timers work);
 * - water: `goal` (in the profile's unit), `container` ("Name:amount", repeatable via `containers=a:8,b:16`);
 * - gym-active: `rest` ("1": a rest is running, `restSec` long, default 90), `done` (sets ticked on the first slot, default 1);
 * - claude-demo: turns the Claude access demo on;
 * - reset: real clock, no gym draft, demo off.
 */
export function applyFixture(scenario: string, params: Record<string, string | undefined>, now: number = Date.now()): FixtureResult {
  if (!__DEV__) return { ok: false, reason: 'not_dev' };
  if (!signedInMember()) return { ok: false, reason: 'not_member' };
  if (!(SCENARIOS as readonly string[]).includes(scenario)) return { ok: false, reason: 'unknown_scenario' };
  switch (scenario as Scenario) {
    case 'clock': {
      const at = params.at ? Date.parse(params.at) : Number.NaN;
      if (!Number.isFinite(at)) return { ok: false, reason: 'bad_params' };
      const offset = at - now;
      setClock(() => Date.now() + offset);
      return { ok: true };
    }
    case 'water': {
      const unit = unitFor(useProfile.getState().profile?.units);
      const goal = num(params.goal);
      if (goal != null && !setGoal(unit, goal)) return { ok: false, reason: 'bad_params' };
      for (const c of (params.containers ?? '').split(',').filter(Boolean)) {
        const [name, amount] = c.split(':');
        const a = num(amount);
        if (!name || a == null || addContainer(unit, name, a) != null) return { ok: false, reason: 'bad_params' };
      }
      return { ok: true };
    }
    case 'gym-active': {
      const restSec = num(params.restSec) ?? 90;
      const done = num(params.done) ?? 1;
      const d: GymDraft = createDraft({
        clientId: newClientId(),
        sequenceNo: 1,
        localDate: new Date(now).toISOString().slice(0, 10),
        now,
        gym: null,
        lastUsed: {} as Record<SlotId, string | null>,
        last: {},
      });
      const first = (SLOTS as readonly SlotId[]).find((s) => d.exercises[s]?.exercise != null);
      if (first) {
        const ex = d.exercises[first];
        let left = done;
        ex.sets = ex.sets.map((s) => (left > 0 && !s.done ? (left--, { ...s, done: true, doneAt: now }) : s));
        if (params.rest === '1') {
          const rest = { endAt: now + restSec * 1000, durationMs: restSec * 1000, nextLabel: '', afterSlot: first, afterIndex: 0 };
          d.rest = { ...rest, nextLabel: restNextLabel(d, rest) };
        }
      }
      saveDraft(d);
      return { ok: true };
    }
    case 'claude-demo':
      setClaudeDemo(true);
      return { ok: true };
    case 'reset':
      setClock(null);
      clearDraft();
      setClaudeDemo(false);
      return { ok: true };
  }
}
