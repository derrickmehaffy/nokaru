import { localDateOf, mondayOf } from '../shared/dates';
import { PREFERENCE_KEYS, PUSHUP_RUNGS, Preferences, type Profile, type PushupRung } from '../shared/schemas';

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
export const PROFILE_READ_FIELDS = ['documentId', 'updatedAt', 'mcpSharing', 'stepsChangedWeekOf', 'pushupRungBy', 'preferences', 'preferencesUpdatedAt', ...PROFILE_FIELDS];

/**
 * preferences.md §2: the stored object as answered, each key only with a value on its list (a key
 * a later release dropped, or a stored oddity, is left out rather than failing the profile).
 */
export function preferencesOf(stored: unknown): Preferences {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const out: Record<string, unknown> = {};
  for (const key of PREFERENCE_KEYS) {
    const one = Preferences.safeParse({ [key]: (stored as Record<string, unknown>)[key] });
    if (one.success && one.data[key] !== undefined) out[key] = one.data[key];
  }
  return out as Preferences;
}

/** The per-key times as answered: each a string, for a known key only. */
export function preferencesUpdatedAtOf(stored: unknown): Record<string, string> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored as Record<string, unknown>).filter(([k, v]) => (PREFERENCE_KEYS as string[]).includes(k) && typeof v === 'string')) as Record<string, string>;
}

/**
 * preferences.md §2: a PATCH's keys merged into the stored object. A value sets its key, `null`
 * clears it; each key written gets the server's time. Keys not sent keep their values and times.
 */
export function mergePreferences(stored: unknown, storedTimes: unknown, patch: Record<string, unknown>, now = new Date()): { preferences: Preferences; preferencesUpdatedAt: Record<string, string> } {
  const preferences: Record<string, unknown> = { ...preferencesOf(stored) };
  const times: Record<string, string> = { ...preferencesUpdatedAtOf(storedTimes) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete preferences[key];
    else preferences[key] = value;
    times[key] = now.toISOString();
  }
  return { preferences: preferences as Preferences, preferencesUpdatedAt: times };
}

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
    // preferences.md §2: always answered, `{}` when none is set
    preferences: preferencesOf(row.preferences),
    preferencesUpdatedAt: preferencesUpdatedAtOf(row.preferencesUpdatedAt),
    updatedAt: iso(row.updatedAt),
  };
}
