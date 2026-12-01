/**
 * The cover-screen developer fixtures (security conditions 5, 6): they set device-only state for a
 * member who really signed in, refuse otherwise, never touch the session or its token, and the link
 * only ever leads to an in-app path. The release bundle's lack of them is checked on the built bundle
 * (scripts/check-release-bundle.sh, android-ci), not here.
 */
import * as SecureStore from 'expo-secure-store';
import type { Profile } from '@nokaru/shared';

import { useAuth } from '@/auth/state';
import { now, setClock } from '@/data/clock';
import { isClaudeDemoOn, setClaudeDemo } from '@/features/claudeAccess/devDemo';
import { clearDraft, loadDraft } from '@/features/gym/draft';
import { getWaterSettings, resetWaterSettingsForTests } from '@/features/water/settings';
import { clearProfilePatch } from '@/state/profilePatch';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { applyFixture, FIXTURES_MARKER, signedInMember } from '../fixtures';
import { parseFixtureUrl } from '../listen';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
  getItem: jest.fn(),
  setItem: jest.fn(),
}));

const T = Date.parse('2026-12-01T17:00:00.000Z');
const PROFILE = { units: 'imperial', timezone: 'UTC', startDate: '2026-11-01' } as unknown as Profile;

function member() {
  useAuth.setState({ status: 'member' } as never);
  useSession.setState({ role: 'Member', expired: false });
  useProfile.setState({ profile: { ...PROFILE } });
}

beforeEach(() => {
  setClock(null);
  clearDraft();
  setClaudeDemo(false);
  resetWaterSettingsForTests();
  clearProfilePatch();
  jest.clearAllMocks();
});
afterEach(() => {
  setClock(null);
  clearProfilePatch();
  useProfile.setState({ profile: null });
  useSession.setState({ role: null, expired: false });
});

describe('dev fixtures', () => {
  it('refuse and change nothing without a really signed-in member', () => {
    useAuth.setState({ status: 'signedOut' } as never);
    useSession.setState({ role: null, expired: false });
    expect(signedInMember()).toBe(false);
    expect(applyFixture('gym-active', { rest: '1' }, T)).toEqual({ ok: false, reason: 'not_member' });
    expect(applyFixture('claude-demo', {}, T)).toEqual({ ok: false, reason: 'not_member' });
    expect(loadDraft()).toBeNull();
    expect(isClaudeDemoOn()).toBe(false);
    // Signed in, but the session expired: still refused
    member();
    useSession.setState({ role: 'Member', expired: true });
    expect(applyFixture('claude-demo', {}, T)).toEqual({ ok: false, reason: 'not_member' });
  });

  it('gym-active: a session in progress with one set done and a rest running', () => {
    member();
    expect(applyFixture('gym-active', { rest: '1', restSec: '120' }, T)).toEqual({ ok: true });
    const d = loadDraft()!;
    expect(d.localDate).toBe('2026-12-01');
    expect(Object.values(d.exercises).flatMap((e) => e.sets).filter((s) => s.done)).toHaveLength(1);
    expect(d.rest).toMatchObject({ endAt: T + 120_000, durationMs: 120_000 });
    // Not resting
    applyFixture('gym-active', {}, T);
    expect(loadDraft()?.rest).toBeNull();
  });

  it('water: the goal and containers, in the profile unit', () => {
    member();
    expect(applyFixture('water', { goal: '80', containers: 'Yeti:26' }, T)).toEqual({ ok: true });
    const w = getWaterSettings('oz');
    expect(Math.round(w.goalMl)).toBe(2366);
    expect(w.containers.at(-1)).toMatchObject({ name: 'Yeti' });
    expect(applyFixture('water', { goal: '5' }, T)).toEqual({ ok: false, reason: 'bad_params' });
  });

  it('clock: runs from the given moment (still ticking); reset puts back the real clock and clears it all', () => {
    member();
    expect(applyFixture('clock', { at: '2026-11-30T15:00:00.000Z' }, Date.now())).toEqual({ ok: true });
    expect(Math.abs(now() - Date.parse('2026-11-30T15:00:00.000Z'))).toBeLessThan(5000);
    expect(applyFixture('clock', { at: 'soon' }, T)).toEqual({ ok: false, reason: 'bad_params' });
    applyFixture('claude-demo', {}, T);
    applyFixture('gym-active', {}, T);
    expect(isClaudeDemoOn()).toBe(true);
    expect(applyFixture('reset', {}, T)).toEqual({ ok: true });
    expect(Math.abs(now() - Date.now())).toBeLessThan(1000);
    expect(loadDraft()).toBeNull();
    expect(isClaudeDemoOn()).toBe(false);
  });

  it('never reads, writes or deletes the session token', () => {
    member();
    for (const s of ['clock', 'water', 'gym-active', 'claude-demo', 'reset']) applyFixture(s, { at: '2026-11-30T15:00:00.000Z', goal: '64' }, T);
    for (const fn of Object.values(SecureStore)) if (jest.isMockFunction(fn)) expect(fn).not.toHaveBeenCalled();
  });

  it('an unknown scenario is refused', () => {
    member();
    expect(applyFixture('sign-in', {}, T)).toEqual({ ok: false, reason: 'unknown_scenario' });
  });

  it('the link: only nokaru:///dev/fixture, and `next` only an in-app path', () => {
    expect(parseFixtureUrl('nokaru:///dev/fixture?scenario=gym-active&rest=1&next=/gym')).toMatchObject({ scenario: 'gym-active', params: { rest: '1' }, next: '/gym' });
    expect(parseFixtureUrl('nokaru:///progress')).toBeNull();
    expect(parseFixtureUrl('nokaru:///dev/fixture?scenario=reset&next=https://evil.example')?.next).toBeNull();
    expect(parseFixtureUrl('nokaru:///dev/fixture?scenario=reset&next=//evil.example')?.next).toBeNull();
    expect(FIXTURES_MARKER).toBe('nokaru-dev-fixtures-v1');
  });
});
