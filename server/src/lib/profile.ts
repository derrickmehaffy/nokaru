import type { Profile } from '../shared/schemas';

/** The profile attributes Nokaru adds to the end-users profile (see the schema extension). */
export const PROFILE_FIELDS = [
  'heightCm',
  'birthDate',
  'formulaBasis',
  'activityLevel',
  'goalWeightKg',
  'startWeightKg',
  'startDate',
  'calorieTarget',
  'proteinTargetG',
  'stepsTarget',
  'units',
  'timezone',
  'theme',
  'favoriteRecipes',
  'medicationMode',
  'medicationStartDate',
] as const;

/** What /api/me reads of a profile: its fields plus documentId and updatedAt, nothing else. */
export const PROFILE_READ_FIELDS = ['documentId', 'updatedAt', 'mcpSharing', ...PROFILE_FIELDS];

/** Fields that must be set before a profile counts as set up (setup steps 1–2). */
const REQUIRED = ['heightCm', 'birthDate', 'formulaBasis', 'activityLevel', 'goalWeightKg', 'startWeightKg', 'startDate', 'timezone'] as const;

type Row = Record<string, unknown> | null | undefined;

const num = (v: unknown) => (v === null || v === undefined ? v : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : (v as string));
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v as string));

/**
 * The API shape of a stored profile, or null when it is not set up yet (every user has a profile row
 * from sign-up, with the Nokaru fields empty). `complete` skips the check, for a profile just saved.
 */
export function toProfile(row: Row, { complete = false }: { complete?: boolean } = {}): Profile | null {
  if (!row) return null;
  if (!complete && REQUIRED.some((f) => row[f] === null || row[f] === undefined)) return null;
  return {
    documentId: row.documentId as string,
    heightCm: num(row.heightCm) as number,
    birthDate: day(row.birthDate),
    formulaBasis: row.formulaBasis as Profile['formulaBasis'],
    // Deprecated mirror for one release (apps that still read `sex`)
    sex: row.formulaBasis as Profile['formulaBasis'],
    activityLevel: row.activityLevel as Profile['activityLevel'],
    goalWeightKg: num(row.goalWeightKg) as number,
    startWeightKg: num(row.startWeightKg) as number,
    startDate: day(row.startDate),
    calorieTarget: (row.calorieTarget as number | null) ?? null,
    proteinTargetG: (row.proteinTargetG as number | null) ?? null,
    stepsTarget: (row.stepsTarget as number | null) ?? null,
    units: (row.units as Profile['units']) ?? 'imperial',
    timezone: row.timezone as string,
    theme: (row.theme as Profile['theme']) ?? 'dark',
    favoriteRecipes: Array.isArray(row.favoriteRecipes) ? (row.favoriteRecipes as string[]) : [],
    // Read-only here: it changes through PUT /api/me/mcp-sharing (and the authorize page's opt-in)
    mcpSharing: row.mcpSharing === true,
    medicationMode: row.medicationMode === true,
    medicationStartDate: row.medicationStartDate ? day(row.medicationStartDate) : null,
    updatedAt: iso(row.updatedAt),
  };
}
