/**
 * Per-area consent (M7a slice 1b, docs/contracts/mcp-write.md §1–§2). The app registers its areas
 * (registry.setConsentAreas); the consent screen offers a level for each, and this turns the
 * submitted form into exactly the levels picked. The page has no scripts, so a preset is its own
 * submit button, never a client-side toggle.
 *
 * Fail closed: an unknown area is ignored, and a level that isn't offered (above the area's
 * highest, or `write` before write tools exist) is `none`.
 */
export type ConsentLevel = 'none' | 'read' | 'write';

export interface ConsentArea {
  /** The area key (`meals`), stored on the grant. */
  key: string;
  /** What the consent screen calls it, in plain words. */
  label: string;
  /** The highest level the area can be given. */
  highest: Exclude<ConsentLevel, 'none'>;
  /** Health-sensitive: never in a preset, off by default, its own checkbox. */
  health: boolean;
  /** The form field of a health area's checkbox (`include_health_connect` for Health Connect). */
  field?: string;
  /** Shown next to a health area's checkbox. */
  disclosure?: string;
}

/** The levels this consent may offer: `read` until the write scope and tools exist (slice 2). */
export const OFFERED: readonly ConsentLevel[] = ['none', 'read'];

/** The form field of an area's choice in Advanced. */
export const areaField = (area: ConsentArea): string => (area.health ? (area.field ?? `area_${area.key}`) : `area_${area.key}`);

const RANK: Record<ConsentLevel, number> = { none: 0, read: 1, write: 2 };

/** A requested level, capped by what is offered and by the area's highest; anything else is none. */
const level = (value: unknown, area: ConsentArea): ConsentLevel => {
  if (typeof value !== 'string' || !(OFFERED as readonly string[]).includes(value)) return 'none';
  const wanted = value as ConsentLevel;
  return RANK[wanted] > RANK[area.highest] ? 'none' : wanted;
};

/**
 * The levels a consent form grants.
 * - `allow` is the **"Read only" preset**: every non-health area at `read`, the form's Advanced
 *   choices ignored.
 * - `allow_custom` takes each non-health area's Advanced choice.
 * - Health areas are never in a preset: in both cases each is `read` only when its own checkbox
 *   was ticked (value `1` or `read`), else `none`.
 */
export function levelsFromForm(form: Record<string, unknown>, areas: ConsentArea[], decision: 'allow' | 'allow_custom'): Record<string, ConsentLevel> {
  const out: Record<string, ConsentLevel> = {};
  for (const area of areas) {
    const raw = form[areaField(area)];
    if (area.health) out[area.key] = raw === '1' || raw === 'read' ? level('read', area) : 'none';
    else out[area.key] = decision === 'allow' ? level('read', area) : level(raw, area);
  }
  return out;
}
