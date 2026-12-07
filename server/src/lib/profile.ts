import { localDateOf, mondayOf } from '../shared/dates';
import { PUSHUP_RUNGS, type Profile, type PushupRung } from '../shared/schemas';

/**
 * `stepsChangedWeekOf` for a write: the Monday of this week in the profile's time zone when the
 * write changes an existing steps target to another value, else nothing (the first target, set at
 * setup, isn't a change; resending the same value isn't either).
 */
export function stepsChangeOf(
  stored: { stepsTarget?: number | null; timezone?: string | null } | null | undefined,
  write: { stepsTarget?: number | null; timezone?: string | null },
  now = new Date(),
): { stepsChangedWeekOf: string } | Record<string, never> {
  if (!('stepsTarget' in write)) return {};
  const before = stored?.stepsTarget ?? null;
  const after = write.stepsTarget ?? null;
  if (before === null || before === after) return {};
  const tz = write.timezone ?? stored?.timezone ?? 'UTC';
  return { stepsChangedWeekOf: mondayOf(localDateOf(now, tz)) };
}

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
  'waterGoalMl',
  'units',
  'timezone',
  'theme',
  'favoriteRecipes',
  'hiddenRecipes',
  'medicationMode',
  'medicationStartDate',
  'eatingDisorderSafe',
  'targetsVersion',
  'stepRampCap',
  'pushupRung',
] as const;

/** What /api/me reads of a profile: its fields plus documentId, updatedAt and the server's own. */
export const PROFILE_READ_FIELDS = ['documentId', 'updatedAt', 'mcpSharing', 'stepsChangedWeekOf', 'pushupRungBy', ...PROFILE_FIELDS];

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
    waterGoalMl: (row.waterGoalMl as number | null | undefined) ?? null,
    units: (row.units as Profile['units']) ?? 'imperial',
    timezone: row.timezone as string,
    theme: (row.theme as Profile['theme']) ?? 'dark',
    favoriteRecipes: Array.isArray(row.favoriteRecipes) ? (row.favoriteRecipes as string[]) : [],
    hiddenRecipes: Array.isArray(row.hiddenRecipes) ? (row.hiddenRecipes as string[]) : [],
    // Read-only here: it changes through PUT /api/me/mcp-sharing (and the authorize page's opt-in)
    mcpSharing: row.mcpSharing === true,
    medicationMode: row.medicationMode === true,
    medicationStartDate: row.medicationStartDate ? day(row.medicationStartDate) : null,
    // profile.md: the eating-disorder setting, false until the user turns it on
    eatingDisorderSafe: row.eatingDisorderSafe === true,
    // targets-v2.md: 1 or 2, else null (version 1)
    targetsVersion: row.targetsVersion === 1 || row.targetsVersion === 2 ? row.targetsVersion : null,
    // profile.md: the ramp's ceiling, or null (8,000)
    stepRampCap: typeof row.stepRampCap === 'number' ? row.stepRampCap : null,
    // profile.md: the push-up ladder's surface, or null (not chosen); `mcp` while Claude set it
    pushupRung: (PUSHUP_RUNGS as readonly unknown[]).includes(row.pushupRung) ? (row.pushupRung as PushupRung) : null,
    pushupRungBy: row.pushupRungBy === 'mcp' ? 'mcp' : null,
    stepsChangedWeekOf: (row.stepsChangedWeekOf as string | null | undefined) ?? null,
    updatedAt: iso(row.updatedAt),
  };
}
