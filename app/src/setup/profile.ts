/**
 * Building and saving the profile at the end of setup (roadmap §3.3):
 * `PUT /api/me/profile` with `{ data: ProfileInput }`, which answers the Profile.
 */
import { localDateOf, ProfileInput, type ProfileInput as ProfileInputT } from '@nokaru/shared';
import { z } from 'zod';

import { apiFetch, ApiError } from '../api/client';
import { now } from '../data/clock';
import type { ThemePreference } from '../state/settings';
import type { SetupDraft, SetupField } from '../state/setupDraft';
import { isFormulaBasis, toWireProfile, validationSex, type FormulaBasis } from './formulaBasis';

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
 * What setup saves: the ProfileInput fields with `formulaBasis` in place of main's
 * `sex` (setup/formulaBasis.ts bridges the two until server PR #35 is merged).
 */
export type ProfileDraftInput = Partial<Omit<ProfileInputT, 'sex'>> & { formulaBasis?: FormulaBasis };

/** The profile input for a complete draft (steps 1–2). Targets are left computed (no overrides). */
export function buildProfileInput(
  d: SetupDraft,
  opts: { theme: ThemePreference; timezone?: string; at?: number },
): ProfileDraftInput {
  const timezone = opts.timezone ?? deviceTimeZone();
  return {
    heightCm: d.heightCm ?? undefined,
    birthDate: d.birthDate ?? undefined,
    formulaBasis: d.formulaBasis ?? undefined,
    activityLevel: d.activityLevel ?? undefined,
    startWeightKg: d.startWeightKg ?? undefined,
    goalWeightKg: d.goalWeightKg ?? undefined,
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

/**
 * The saved profile as answered. Loose on purpose: until server PR #35 is merged,
 * main's shared Profile can't parse `formulaBasis` (or the 'average' `sex` mirror).
 * TODO(#35): use the shared Profile schema.
 */
export const SavedProfileSchema = z.looseObject({ documentId: z.string() });
export type SavedProfile = z.infer<typeof SavedProfileSchema>;

export type SaveResult =
  /** Saved. `profile` is the server's answer, or null if it didn't match the SavedProfile schema. */
  | { ok: true; profile: SavedProfile | null }
  /** Validation failed here or on the server: fix the fields. */
  | { ok: false; kind: 'invalid'; fieldErrors: Partial<Record<SetupField, string>> }
  /** Offline, server error, 403…: keep the inputs and offer Retry. */
  | { ok: false; kind: 'retry' }
  /** 401: the gate signs out; nothing to show here. */
  | { ok: false; kind: 'signedOut' };

const MISSING_BASIS = { path: ['formulaBasis'], message: 'Choose a formula basis' };

/**
 * Validates with the shared ProfileInput (through the formulaBasis adapter), then PUTs
 * `{ data }` with `formulaBasis` (and the `sex` alias where it exists). Never throws.
 */
export async function saveProfile(input: ProfileDraftInput): Promise<SaveResult> {
  const { formulaBasis, ...rest } = input;
  const basis = isFormulaBasis(formulaBasis) ? formulaBasis : null;
  const parsed = ProfileInput.safeParse({ ...rest, sex: basis ? validationSex(basis) : undefined });
  if (!basis || !parsed.success) {
    const issues = [...(basis ? [] : [MISSING_BASIS]), ...(parsed.success ? [] : parsed.error.issues.filter((i) => i.path[0] !== 'sex'))];
    return { ok: false, kind: 'invalid', fieldErrors: issuesToFieldErrors(issues) };
  }
  try {
    const profile = await apiFetch('/api/me/profile', {
      method: 'PUT',
      body: JSON.stringify({ data: toWireProfile(parsed.data, basis) }),
      schema: SavedProfileSchema,
    });
    return { ok: true, profile };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.kind === 'unauthorized') return { ok: false, kind: 'signedOut' };
      if (e.kind === 'invalid' && e.status != null && e.status >= 200 && e.status < 300) {
        // Saved, but the answer has a shape we didn't expect: don't make the person save again.
        console.warn('setup: profile saved; the response failed the Profile schema');
        return { ok: true, profile: null };
      }
      // A 400 from the server (status set); a response that fails the schema has a 2xx status.
      if (e.kind === 'invalid' && e.status === 400) {
        return { ok: false, kind: 'invalid', fieldErrors: issuesToFieldErrors(e.issues ?? []) };
      }
    }
    return { ok: false, kind: 'retry' };
  }
}
