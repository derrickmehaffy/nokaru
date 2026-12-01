/** levelsFromForm (M7a slice 1b): what a consent form grants, failing closed. */
import { levelsFromForm, type ConsentArea } from '../../src/plugins/end-users-mcp/server/lib/consent-areas';
import { CONSENT_AREAS, HEALTH_AREAS } from '../../src/lib/mcp-areas';

const areas = CONSENT_AREAS as ConsentArea[];

describe('levelsFromForm', () => {
  it('the "Read only" preset: non-health read, health none, whatever the radios say', () => {
    const out = levelsFromForm({ area_meals: 'none', area_hurt_reports: 'read' }, areas, 'allow');
    for (const a of areas) expect(out[a.key]).toBe(HEALTH_AREAS.includes(a.key as never) ? (a.key === 'hurt_reports' ? 'read' : 'none') : 'read');
  });

  it('health areas never come from a preset; only their own checkbox (1 or read) raises them', () => {
    expect(levelsFromForm({}, areas, 'allow')).toMatchObject({ health_connect: 'none', hurt_reports: 'none' });
    expect(levelsFromForm({ include_health_connect: '1' }, areas, 'allow').health_connect).toBe('read');
    expect(levelsFromForm({ include_health_connect: 'yes' }, areas, 'allow').health_connect).toBe('none');
  });

  it('Advanced: each value as picked; missing, unknown or not-offered values are none', () => {
    const out = levelsFromForm({ area_meals: 'read', area_weights: 'write', area_gym: ['read'], area_steps: 'READ' }, areas, 'allow_custom');
    expect(out).toMatchObject({ meals: 'read', weights: 'none', gym: 'none', steps: 'none', targets: 'none' });
  });

  it('every registered area is in the result, and nothing else', () => {
    expect(Object.keys(levelsFromForm({ area_made_up: 'read' }, areas, 'allow_custom')).sort()).toEqual(areas.map((a) => a.key).sort());
  });
});
