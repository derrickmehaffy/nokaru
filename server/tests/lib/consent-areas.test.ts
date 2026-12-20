/** levelsFromForm (M7a slice 1b): what a consent form grants, failing closed. */
import { WRITE_OFFER, levelsFromForm, type ConsentArea } from '../../src/plugins/end-users-mcp/server/lib/consent-areas';
import { HEALTH_AREAS } from '../../src/lib/mcp-areas';

/**
 * The plugin's per-area screen, with the areas the app offered on it before the plain consent
 * (mcp-one-connector.md §2): the plugin still supports a per-area screen for any app that registers one.
 */
const areas: ConsentArea[] = [
  { key: 'meals', label: 'meals', highest: 'write', health: false },
  { key: 'weights', label: 'weight', highest: 'write', health: false },
  { key: 'gym', label: 'gym', highest: 'write', health: false },
  { key: 'steps', label: 'steps', highest: 'read', health: false },
  { key: 'targets', label: 'targets', highest: 'read', health: false },
  { key: 'health_connect', label: 'Health Connect data', highest: 'read', health: true, field: 'include_health_connect' },
  { key: 'hurt_reports', label: 'hurt notes', highest: 'read', health: true, field: 'area_hurt_reports' },
];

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

  it('M7b: without the write offer, write is none everywhere, even from "Read & write all"', () => {
    expect(JSON.stringify(levelsFromForm({ area_meals: 'write' }, areas, 'allow_all'))).not.toContain('write');
    expect(levelsFromForm({ area_meals: 'write' }, areas, 'allow_custom').meals).toBe('none');
  });

  it('M7b: with it, "Read & write all" gives each non-health area its highest, health areas none unless ticked (and then only read)', () => {
    const out = levelsFromForm({ area_hurt_reports: 'write', include_health_connect: '1' }, areas, 'allow_all', WRITE_OFFER);
    for (const a of areas.filter((x) => !x.health)) expect(out[a.key]).toBe(a.highest);
    expect(out).toMatchObject({ hurt_reports: 'none', health_connect: 'read' });
    expect(levelsFromForm({ area_weights: 'write', area_steps: 'write' }, areas, 'allow_custom', WRITE_OFFER)).toMatchObject({ weights: 'write', steps: 'none' });
  });
});
