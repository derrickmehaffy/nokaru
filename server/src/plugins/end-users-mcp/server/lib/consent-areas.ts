/**
 * Per-area consent (M7a slice 1b, docs/contracts/mcp-write.md §1–§2). The app registers its areas
 * (registry.setConsentAreas); the consent screen offers a level for each, and this turns the
 * submitted form into exactly the levels picked. The page has no scripts, so a preset is its own
 * submit button, never a client-side toggle.
 *
 * Fail closed: an unknown area is ignored, and a level that isn't offered (above the area's
 * highest, or `write` when the client didn't ask for the write scope) is `none`.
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
  /**
   * What `write` on this area allows, in plain words ("Change your push-up surface"), shown under the
   * area when write is offered and with the write wording. Only for an area whose write isn't
   * already named by the screen's write paragraph.
   */
  writeLine?: string;
}

/** The wording versions a per-area consent is logged with: without and with a `write` level. */
export interface ConsentWording {
  areas: string;
  write: string;
}

/** The levels a consent offers without the write scope, and with it (M7b). */
export const READ_OFFER: readonly ConsentLevel[] = ['none', 'read'];
export const WRITE_OFFER: readonly ConsentLevel[] = ['none', 'read', 'write'];

/** The consent decisions that allow: the two presets and Advanced. */
export type AllowDecision = 'allow' | 'allow_all' | 'allow_custom';
export const isAllow = (value: unknown): value is AllowDecision => value === 'allow' || value === 'allow_all' || value === 'allow_custom';

/** The form field of an area's choice in Advanced. */
export const areaField = (area: ConsentArea): string => (area.health ? (area.field ?? `area_${area.key}`) : `area_${area.key}`);

const RANK: Record<ConsentLevel, number> = { none: 0, read: 1, write: 2 };

/** A requested level, if it is offered and at most the area's highest; anything else is none. */
const level = (value: unknown, area: ConsentArea, offered: readonly ConsentLevel[]): ConsentLevel => {
  if (typeof value !== 'string' || !(offered as readonly string[]).includes(value)) return 'none';
  const wanted = value as ConsentLevel;
  return RANK[wanted] > RANK[area.highest] ? 'none' : wanted;
};

/**
 * The levels a consent form grants.
 * - `allow` is the **"Read only" preset**: every non-health area at `read`, the form's Advanced
 *   choices ignored.
 * - `allow_all` is the **"Read & write all" preset** (only with the write scope offered): every
 *   non-health area at its highest offered level.
 * - `allow_custom` takes each non-health area's Advanced choice.
 * - Health areas are never in a preset: in every case each is `read` only when its own checkbox
 *   was ticked (value `1` or `read`), else `none`. Never `write`.
 */
export function levelsFromForm(form: Record<string, unknown>, areas: ConsentArea[], decision: AllowDecision, offered: readonly ConsentLevel[] = READ_OFFER): Record<string, ConsentLevel> {
  const out: Record<string, ConsentLevel> = {};
  for (const area of areas) {
    const raw = form[areaField(area)];
    if (area.health) out[area.key] = raw === '1' || raw === 'read' ? level('read', area, READ_OFFER) : 'none';
    else if (decision === 'allow') out[area.key] = level('read', area, offered);
    else if (decision === 'allow_all') out[area.key] = offered.includes(area.highest) ? area.highest : level('read', area, offered);
    else out[area.key] = level(raw, area, offered);
  }
  return out;
}
