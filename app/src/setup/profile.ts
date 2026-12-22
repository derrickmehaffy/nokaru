/**
 * Building and saving the profile at the end of setup (roadmap §3.3):
 * `PUT /api/me/profile` with `{ data: ProfileInput }`, which answers the Profile.
 *
 * The write goes through the offline profile patch (state/profilePatch.ts, follow-up 3) and is
 * sent at once. Setup still waits for the server: there is no profile on the device to put an
 * offline change on yet (a Profile needs the server's documentId), so a patch that wasn't sent is
 * discarded and the screen offers Retry with the inputs kept, as before. A 400 discards it too and
 * shows the field errors.
 */
import { localDateOf, Profile, ProfileInput, type ProfileInput as ProfileInputT } from '@nokaru/shared';

import { apiFetch } from '../api/client';
import { handleForbidden } from '../auth/state';
import { now } from '../data/clock';
import { runGuarded, type Api } from '../data/sync';
import { serverHasMaintenanceGoal, serverHasTargetsVersion } from '../features/appConfig/appConfig';
import { clearProfilePatch, flushProfilePatchDetailed, queueProfilePatch } from '../state/profilePatch';
import type { ThemePreference } from '../state/settings';
import { setupGoalWeightKg, type SetupDraft, type SetupField } from '../state/setupDraft';

/** The raw device zone; an object so tests can stub it (jest's Intl isn't the module's). */
export const device = {
  resolvedTimeZone: (): string | undefined => Intl.DateTimeFormat().resolvedOptions().timeZone,
};

/**
 * The device's IANA timezone, from Hermes' Intl (ICU-backed on Android). Intl
 * rather than expo-localization: no extra native module, and it is the same
 * Intl that `localDateOf` and the shared `TimeZone` check use, so the zone we
 * save is one this runtime can compute days in. 'UTC' only if Intl has none.
 */
export function deviceTimeZone(): string {
  try {
    const tz = device.resolvedTimeZone();
    if (tz) {
      // Throws on a zone this runtime can't use.
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    }
  } catch {
    // fall through
  }
  return 'UTC';
}

/**
 * The targets version a new user starts on (targets-v2.md §2, §5): 2 once the server stores it,
 * else 1 (null). Sent only when the server has no profile yet (saveProfile): an existing account
 * reaching setup is never upgraded without the offer.
 */
export const setupTargetsVersion = (): 2 | null => (serverHasTargetsVersion() ? 2 : null);

/** What setup saves: the shared ProfileInput with `formulaBasis` (never the deprecated `sex`). */
export type ProfileDraftInput = Partial<Omit<ProfileInputT, 'sex'>>;

/** The profile input for a complete draft (steps 1–2). Targets are left computed (no overrides). */
export function buildProfileInput(
  d: SetupDraft,
  opts: { theme: ThemePreference; timezone?: string; at?: number },
): ProfileDraftInput {
  const timezone = opts.timezone ?? deviceTimeZone();
  // Keep steady (maintenance.md §1): the start weight is the centre and the goal weight; sent only
  // while the server announces maintenanceGoal
  const steady = d.goal === 'maintain' && serverHasMaintenanceGoal() && d.startWeightKg != null;
  return {
    heightCm: d.heightCm ?? undefined,
    birthDate: d.birthDate ?? undefined,
    formulaBasis: d.formulaBasis ?? undefined,
    activityLevel: d.activityLevel ?? undefined,
    startWeightKg: d.startWeightKg ?? undefined,
    goalWeightKg: (steady ? setupGoalWeightKg(d) : d.goalWeightKg) ?? undefined,
    ...(steady ? { goal: 'maintain' as const, maintainWeightKg: d.startWeightKg ?? undefined } : {}),
    startDate: localDateOf(new Date(opts.at ?? now()), timezone),
    units: d.units,
    timezone,
    theme: opts.theme,
  };
}

const FIELD_NAMES: Record<Exclude<SetupField, 'form'>, true> = {
  heightCm: true,
  birthDate: true,
  formulaBasis: true,
  activityLevel: true,
  startWeightKg: true,
  goalWeightKg: true,
};

/** zod issues (client-side or a 400's `error.details.issues`) → one message per setup field. */
export function issuesToFieldErrors(issues: readonly unknown[]): Partial<Record<SetupField, string>> {
  const out: Partial<Record<SetupField, string>> = {};
  for (const raw of issues) {
    const issue = raw as { path?: unknown[]; message?: unknown };
    const raw0 = Array.isArray(issue.path) ? issue.path[0] : undefined;
    // An older server names the basis `sex`; it's the same field.
    const key = raw0 === 'sex' ? 'formulaBasis' : raw0;
    const message = typeof issue.message === 'string' && issue.message ? issue.message : 'Check this value';
    const field: SetupField = typeof key === 'string' && key in FIELD_NAMES ? (key as SetupField) : 'form';
    if (!out[field]) out[field] = message;
  }
  if (Object.keys(out).length === 0) out.form = 'Check your details and try again.';
  return out;
}

export type SaveResult =
  /** Saved. `profile` is the server's answer, or null if it didn't match the shared Profile schema. */
  | { ok: true; profile: Profile | null }
  /** Validation failed here or on the server: fix the fields. */
  | { ok: false; kind: 'invalid'; fieldErrors: Partial<Record<SetupField, string>> }
  /** Offline, server error, 403…: keep the inputs and offer Retry. */
  | { ok: false; kind: 'retry' }
  /** 401: the gate signs out; nothing to show here. */
  | { ok: false; kind: 'signedOut' };

/** Shown when the server can't store In between yet (a server from before #35). */
export const AVERAGE_NOT_SUPPORTED =
  'This server needs an update before In between can be saved. Pick another option for now, or try again later.';

/**
 * Validates with the shared ProfileInput, queues it as the profile patch and sends it at once
 * (`{ data }` with `formulaBasis`, merged over the server's profile if one exists). Never throws.
 */
export async function saveProfile(input: ProfileDraftInput, api: Api = apiFetch): Promise<SaveResult> {
  const parsed = ProfileInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, kind: 'invalid', fieldErrors: issuesToFieldErrors(parsed.error.issues) };
  }
  try {
    const version = setupTargetsVersion();
    const queued = queueProfilePatch(parsed.data, version ? { ifNew: { targetsVersion: version } } : {});
    const sent = await runGuarded(api, (guarded) => flushProfilePatchDetailed(guarded, { onForbidden: () => handleForbidden() }));
    // Joined a flight that was already sending an older patch: this input wasn't sent (review 6)
    if (sent?.seq !== undefined && sent.seq < queued) {
      clearProfilePatch();
      return { ok: false, kind: 'retry' };
    }
    if (sent?.result === 'sent') {
      // A 2xx whose answer didn't match the shared Profile schema: saved all the same
      if (!sent.profile) console.warn('setup: profile saved; the response failed the Profile schema');
      return { ok: true, profile: sent.profile ?? null };
    }
    if (sent?.result === 'invalid') {
      const fieldErrors = issuesToFieldErrors(sent.issues ?? []);
      // A server older than #35 refuses 'average' (on `sex` or `formulaBasis`): say so calmly
      // instead of showing the raw validation text.
      if (parsed.data.formulaBasis === 'average' && fieldErrors.formulaBasis) {
        fieldErrors.formulaBasis = AVERAGE_NOT_SUPPORTED;
      }
      return { ok: false, kind: 'invalid', fieldErrors };
    }
    // Not sent: nothing to put it on locally, so it isn't kept (the draft keeps the inputs)
    clearProfilePatch();
    if (sent?.kind === 'unauthorized') return { ok: false, kind: 'signedOut' };
    return { ok: false, kind: 'retry' };
  } catch (e) {
    console.warn('setup: the profile could not be saved', e);
    clearProfilePatch();
    return { ok: false, kind: 'retry' };
  }
}
