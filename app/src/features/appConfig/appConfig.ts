/**
 * GET /api/app-config (docs/contracts/notices.md): public, the same for everyone, cached 5
 * minutes. Today it carries `minVersionCode`: a build below it shows a calm "Update available"
 * prompt with a link to the latest GitHub Release. Never forced: the app keeps working offline.
 */
import * as Application from 'expo-application';
import Storage from 'expo-sqlite/kv-store';
import { z } from 'zod';
import { create } from 'zustand';

import { apiFetch } from '@/api/client';
import { now } from '@/data/clock';

/** Where "Get the update" goes: a constant, never a URL from the server. */
export const LATEST_RELEASE_URL = 'https://github.com/derrickmehaffy/nokaru/releases/latest';
/** "Not now" hides the prompt for a day; then it comes back. */
export const SNOOZE_MS = 24 * 60 * 60_000;

/** At most one read per this long (on start and resume). */
export const REFETCH_MS = 15 * 60_000;

export const APP_CONFIG_KEY = 'appConfig.cache';
export const UPDATE_SNOOZE_KEY = 'appConfig.updateSnoozedAt';

/**
 * Unknown keys are ignored (the contract may add some). `connectorUrl` is read loosely here (any
 * value) and checked by features/claudeAccess/connector.ts, so a bad one can never fail the whole
 * read and lose `minVersionCode`.
 */
const AppConfigSchema = z
  .object({ minVersionCode: z.number().int().nonnegative().nullable(), connectorUrl: z.unknown().optional(), myFoods: z.unknown().optional(), activities: z.unknown().optional(), gymHrPatch: z.unknown().optional() })
  .passthrough();

/**
 * The Claude connector's address from the server: a string, `null` (the connector is off), or
 * `undefined` (not sent: an older server, or never read). Only a string or null is kept.
 */
export type ConnectorUrlValue = string | null | undefined;

const connectorValueOf = (v: unknown): ConnectorUrlValue => (typeof v === 'string' || v === null ? v : undefined);

interface AppConfigState {
  minVersionCode: number | null;
  connectorUrl: ConnectorUrlValue;
  /**
   * The server takes "My foods" and label nutrients (my-foods.md §6). Until it says so, the app
   * hides My foods and never sends `food` or `nutrients` (an older server refuses unknown keys).
   */
  myFoods: boolean;
  /** The server takes ad-hoc workouts (activity-session, docs/contracts/activity.md): only then the app offers them. */
  activities: boolean;
  /** The server applies the gym heart-rate patch (activity.md §2: setHeartRates, cardioEnrichment). */
  gymHrPatch: boolean;
  fetchedAt: number | null;
  snoozedAt: number | null;
}

function load(): AppConfigState {
  try {
    const raw = Storage.getItemSync(APP_CONFIG_KEY);
    const cache = raw ? (JSON.parse(raw) as { minVersionCode?: unknown; connectorUrl?: unknown; myFoods?: unknown; activities?: unknown; gymHrPatch?: unknown; fetchedAt?: unknown }) : {};
    const snooze = Number(Storage.getItemSync(UPDATE_SNOOZE_KEY));
    return {
      minVersionCode: Number.isInteger(cache.minVersionCode) ? (cache.minVersionCode as number) : null,
      connectorUrl: connectorValueOf(cache.connectorUrl),
      myFoods: cache.myFoods === true,
      activities: cache.activities === true,
      gymHrPatch: cache.gymHrPatch === true,
      fetchedAt: typeof cache.fetchedAt === 'number' ? cache.fetchedAt : null,
      snoozedAt: Number.isFinite(snooze) && snooze > 0 ? snooze : null,
    };
  } catch {
    return { minVersionCode: null, connectorUrl: undefined, myFoods: false, activities: false, gymHrPatch: false, fetchedAt: null, snoozedAt: null };
  }
}

export const useAppConfig = create<AppConfigState>()(() => load());

/** Whether the server announced My foods (app-config `myFoods: true`), as last read. */
export const serverHasMyFoods = (): boolean => useAppConfig.getState().myFoods;

/** Whether the server announced ad-hoc workouts (app-config `activities: true`), as last read. */
export const serverHasActivities = (): boolean => useAppConfig.getState().activities;

/** Whether the server applies the gym heart-rate patch (app-config `gymHrPatch: true`), as last read. */
export const serverHasGymHrPatch = (): boolean => useAppConfig.getState().gymHrPatch;

const shouldFetch = (last: number | null, at: number) => last == null || at - last >= REFETCH_MS || at < last;

/** The installed build's versionCode (Android's integer build number), or null when unknown. */
export function versionCodeOf(nativeBuildVersion: string | null | undefined): number | null {
  const n = Number(nativeBuildVersion);
  return nativeBuildVersion && Number.isInteger(n) && n >= 0 ? n : null;
}

export function installedVersionCode(): number | null {
  return versionCodeOf(Application.nativeBuildVersion);
}

/** A build below the server's minimum. An unknown build or no minimum never prompts. */
export function needsUpdate(installed: number | null, minVersionCode: number | null): boolean {
  return installed != null && minVersionCode != null && installed < minVersionCode;
}

/** Whether to show the prompt now: needed, and not snoozed in the last day. */
export function showUpdatePrompt(
  installed: number | null,
  s: Pick<AppConfigState, 'minVersionCode' | 'snoozedAt'>,
  at: number,
): boolean {
  if (!needsUpdate(installed, s.minVersionCode)) return false;
  return s.snoozedAt == null || at - s.snoozedAt >= SNOOZE_MS || at < s.snoozedAt;
}

let inFlight: Promise<void> | null = null;

/** Reads /api/app-config when due (no token: it's public). A failure keeps the cached value. */
export function refreshAppConfig(opts: { force?: boolean } = {}): Promise<void> {
  if (inFlight) return inFlight;
  const t = now();
  if (!opts.force && !shouldFetch(useAppConfig.getState().fetchedAt, t)) return Promise.resolve();
  inFlight = (async () => {
    try {
      const body = await apiFetch('/api/app-config', { schema: AppConfigSchema, auth: false, handleAuthErrors: false });
      const connectorUrl = connectorValueOf(body.connectorUrl);
      // Only a literal true turns it on; absent (an older server) or anything else is off
      const myFoods = body.myFoods === true;
      const activities = body.activities === true;
      const gymHrPatch = body.gymHrPatch === true;
      useAppConfig.setState({ minVersionCode: body.minVersionCode, connectorUrl, myFoods, activities, gymHrPatch, fetchedAt: t });
      try {
        Storage.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: body.minVersionCode, connectorUrl, myFoods, activities, gymHrPatch, fetchedAt: t }));
      } catch {
        // cache only
      }
    } catch {
      // offline or not deployed yet: keep what we have
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function snoozeUpdatePrompt(at: number): void {
  useAppConfig.setState({ snoozedAt: at });
  try {
    Storage.setItemSync(UPDATE_SNOOZE_KEY, String(at));
  } catch {
    // only this run
  }
}

/** Tests: forget everything. */
export function resetAppConfig(): void {
  try {
    Storage.removeItemSync(APP_CONFIG_KEY);
    Storage.removeItemSync(UPDATE_SNOOZE_KEY);
  } catch {
    // ignore
  }
  useAppConfig.setState({ minVersionCode: null, connectorUrl: undefined, myFoods: false, activities: false, gymHrPatch: false, fetchedAt: null, snoozedAt: null });
}
