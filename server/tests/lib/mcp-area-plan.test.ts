/** planAreaChange and isFresh (M7a slice 1c): the rules of a settings change, without a server. */
import { planAreaChange } from '../../src/lib/mcp-areas';
import { FRESH_MS, isFresh, recordStepUp, resetStepUps } from '../../src/lib/step-up';

const CEILING = { meals: 'write', weights: 'read', gym: 'read', health_connect: 'read', hurt_reports: 'read' } as const;

describe('planAreaChange', () => {
  it('lowers and raises within the ceiling; raises are listed for step-up', () => {
    const plan = planAreaChange({ current: { meals: 'read', weights: 'read' }, ceiling: CEILING, requested: { meals: 'write', weights: 'none' } });
    expect(plan).toMatchObject({ ok: true, raises: [{ area: 'meals', from: 'read', to: 'write' }] });
    if (plan.ok) expect(plan.changes).toHaveLength(2);
  });

  it('an explicit level above the ceiling is reconsent_required; a preset is capped at the ceiling instead', () => {
    expect(planAreaChange({ current: {}, ceiling: CEILING, requested: { weights: 'write' } })).toEqual({ ok: false, code: 'reconsent_required' });
    const preset = planAreaChange({ current: {}, ceiling: CEILING, requested: {}, preset: 'read_write_all' });
    expect(preset.ok && preset.next).toMatchObject({ meals: 'write', weights: 'read', steps: 'none', health_connect: 'none' });
  });

  it('invalid areas or levels, and above an area’s highest', () => {
    for (const requested of [{ nope: 'read' }, { meals: 'admin' }, { steps: 'write' }, { meals: 1 }]) {
      expect(planAreaChange({ current: {}, ceiling: CEILING, requested })).toEqual({ ok: false, code: 'invalid_areas' });
    }
  });

  it('health: one raise at a time; Health Connect needs the disclosure; lowering them is always fine', () => {
    expect(planAreaChange({ current: {}, ceiling: CEILING, requested: { health_connect: 'read', hurt_reports: 'read' }, disclosureShown: true })).toEqual({ ok: false, code: 'health_one_at_a_time' });
    expect(planAreaChange({ current: {}, ceiling: CEILING, requested: { health_connect: 'read' } })).toEqual({ ok: false, code: 'disclosure_required' });
    expect(planAreaChange({ current: { health_connect: 'read', hurt_reports: 'read' }, ceiling: CEILING, requested: { health_connect: 'none', hurt_reports: 'none' } }).ok).toBe(true);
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
