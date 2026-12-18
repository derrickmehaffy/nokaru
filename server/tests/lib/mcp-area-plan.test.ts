/** planAreaChange (mcp-one-connector.md §3) and isFresh: the rules of a settings change, without a server. */
import { ceilingForOlderApps, planAreaChange, presetHighestOn } from '../../src/lib/mcp-areas';
import { FRESH_MS, isFresh, recordStepUp, resetStepUps } from '../../src/lib/step-up';

describe('planAreaChange', () => {
  it('a merge: areas left out keep their level; raises are listed, and there is no ceiling', () => {
    const plan = planAreaChange({ current: { meals: 'read', weights: 'read', water: 'write' }, requested: { meals: 'write', weights: 'none' } });
    expect(plan).toMatchObject({ ok: true, raises: [{ area: 'meals', from: 'read', to: 'write' }] });
    if (plan.ok) {
      expect(plan.changes).toHaveLength(2);
      expect(plan.next).toMatchObject({ meals: 'write', weights: 'none', water: 'write' });
    }
    // An echoed level is no change
    const same = planAreaChange({ current: { meals: 'read' }, requested: { meals: 'read' } });
    expect(same.ok && same.changes).toEqual([]);
  });

  it('invalid areas or levels, and above an area’s highest', () => {
    for (const requested of [{ nope: 'read' }, { meals: 'admin' }, { steps: 'write' }, { meals: 1 }]) {
      expect(planAreaChange({ current: {}, requested })).toEqual({ ok: false, code: 'invalid_areas' });
    }
  });

  it('presets: read_write_all stops gym at read and never touches the health areas', () => {
    const preset = planAreaChange({ current: { gym: 'read', health_connect: 'read' }, requested: {}, preset: 'read_write_all' });
    expect(preset.ok && preset.next).toMatchObject({ meals: 'write', weights: 'write', water: 'write', recipes: 'write', gym: 'read', steps: 'read', health_connect: 'read', hurt_reports: 'none' });
    expect(presetHighestOn('main', 'gym')).toBe('read');
    expect(presetHighestOn('main', 'health_connect')).toBe('none');
    expect(presetHighestOn('main', 'meals')).toBe('write');
  });

  it('health areas change together, with no disclosure flag', () => {
    expect(planAreaChange({ current: {}, requested: { health_connect: 'read', hurt_reports: 'read' } }).ok).toBe(true);
  });

  it('a gym raise needs gymLineShown, by request or preset; a gym lower doesn’t', () => {
    expect(planAreaChange({ current: { gym: 'none' }, requested: { gym: 'read' } })).toEqual({ ok: false, code: 'gym_line_required' });
    expect(planAreaChange({ current: { gym: 'none' }, requested: {}, preset: 'read_only' })).toEqual({ ok: false, code: 'gym_line_required' });
    expect(planAreaChange({ current: { gym: 'read' }, requested: { gym: 'write' }, gymLineShown: true }).ok).toBe(true);
    expect(planAreaChange({ current: { gym: 'write' }, requested: { gym: 'none' } }).ok).toBe(true);
    // A preset that leaves gym where it is needs nothing
    expect(planAreaChange({ current: { gym: 'read' }, requested: {}, preset: 'read_write_all' }).ok).toBe(true);
  });

  it('the older apps’ ceiling: each highest, gym at its level capped at read; a gym grant’s is gym write', () => {
    expect(ceilingForOlderApps('main', { gym: 'none' })).toMatchObject({ meals: 'write', steps: 'read', health_connect: 'read', gym: 'none' });
    expect(ceilingForOlderApps('main', { gym: 'read' }).gym).toBe('read');
    expect(ceilingForOlderApps('main', { gym: 'write' }).gym).toBe('read');
    expect(ceilingForOlderApps('gym', {})).toEqual({ gym: 'write' });
    // An older app never offers an opt-in area, whatever its level (QA 3's M16 on #887)
    expect(ceilingForOlderApps('main', { foods: 'write' }).foods).toBe('none');
  });
});

describe('isFresh', () => {
  beforeEach(() => resetStepUps());
  const now = Date.now();
  it('by the session’s createdAt or its last step-up, within 10 minutes', async () => {
    expect(await isFresh({ id: 's1', createdAt: new Date(now - 60_000) }, now)).toBe(true);
    expect(await isFresh({ id: 's1', createdAt: new Date(now - FRESH_MS - 1) }, now)).toBe(false);
    await recordStepUp('s1', 'u1', now - 5_000);
    expect(await isFresh({ id: 's1', createdAt: new Date(now - FRESH_MS * 3) }, now)).toBe(true);
    expect(await isFresh({ id: 's1', createdAt: new Date(now - FRESH_MS * 3) }, now + FRESH_MS)).toBe(false);
    // Another session isn't fresh from s1's step-up
    expect(await isFresh({ id: 's2', createdAt: new Date(now - FRESH_MS * 3) }, now)).toBe(false);
  });
});
