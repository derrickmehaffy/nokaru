/**
 * The incline push-up ladder (gym-extras.md §2): six rungs from the wall to the floor, the rung kept
 * on the phone, and the plan's own rule for moving: every set to 12 with 2–3 left moves up a rung,
 * under 8 on a set moves back one (as backOff does), anything else stays.
 */
import Storage from 'expo-sqlite/kv-store';

import { clearGymAccountState } from '../accountState';
import { copy } from '../copy';
import { ProfilePatchInput, PUSHUP_RUNGS } from '@nokaru/shared';

import { isRung, loadRung, nextRung, PUSHUP_RUNG_KEY, RUNGS, rungAt, saveRung } from '../pushupLadder';

beforeEach(() => Storage.removeItemSync(PUSHUP_RUNG_KEY));

describe('the rungs', () => {
  it('wall, counter, desk, braced bench, knees, floor: six, in that order', () => {
    expect(RUNGS.map((r) => r.id)).toEqual(['wall', 'counter', 'desk', 'bench', 'knees', 'floor']);
  });

  it("are the shared list the server checks (#704): every shared rung has the app's words, and the server takes each one", () => {
    expect(RUNGS.map((r) => r.id)).toEqual([...PUSHUP_RUNGS]);
    for (const id of PUSHUP_RUNGS) {
      expect(isRung(id)).toBe(true);
      expect(ProfilePatchInput.safeParse({ pushupRung: id }).success).toBe(true);
    }
    for (const v of ['trampoline', '', 'Wall', null, 3, undefined]) expect(isRung(v)).toBe(false);
  });

  it('each has a name, a placement in words and the words "Next time: try …" uses', () => {
    for (const r of RUNGS) {
      expect(r.name).toMatch(/push-up$/);
      expect(r.where.length).toBeGreaterThan(10);
      expect(r.next).toMatch(/^the /);
    }
  });

  it('the bench is a sturdy one braced against a wall, never a chair on wheels', () => {
    expect(rungAt('bench').where).toMatch(/sturdy bench/);
    expect(rungAt('bench').where).toMatch(/braced against a wall/);
    expect(rungAt('bench').where).toMatch(/[Nn]ever a chair on wheels/);
  });

  it('rungAt falls back to the wall for an unknown id', () => {
    expect(rungAt('table' as never).id).toBe('wall');
  });
});

describe('the rule', () => {
  it('every set to 12 with 2–3 left: the next rung', () => {
    expect(nextRung('wall', 'up')).toBe('counter');
    expect(nextRung('desk', 'up')).toBe('bench');
    expect(nextRung('knees', 'up')).toBe('floor');
  });

  it('at the floor it stays the floor', () => {
    expect(nextRung('floor', 'up')).toBe('floor');
  });

  it('not yet: the same rung', () => {
    for (const r of RUNGS) expect(nextRung(r.id, 'same')).toBe(r.id);
  });

  it('under 8 on a set: back one rung, never below the wall', () => {
    expect(nextRung('counter', 'down')).toBe('wall');
    expect(nextRung('floor', 'down')).toBe('knees');
    expect(nextRung('wall', 'down')).toBe('wall');
  });
});

describe('kept on the phone', () => {
  it('starts at the wall', () => {
    expect(loadRung()).toBe('wall');
  });

  it('saves and loads the rung', () => {
    saveRung('desk');
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBe('desk');
    expect(loadRung()).toBe('desk');
  });

  it('an unknown stored value reads as the wall', () => {
    Storage.setItemSync(PUSHUP_RUNG_KEY, 'trampoline');
    expect(loadRung()).toBe('wall');
  });

  it('goes with the account at sign-out', () => {
    saveRung('knees');
    clearGymAccountState();
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBeNull();
    expect(loadRung()).toBe('wall');
  });
});

it('the answers say the rule in words', () => {
  expect(copy['break.ladder.up']).toBe('12 on every set, 2–3 left');
  expect(copy['break.ladder.same']).toBe('Not yet');
  expect(copy['break.ladder.down']).toBe('Under 8 on a set');
});
