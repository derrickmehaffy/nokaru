/**
 * GPS distance for walk, run, ride and hike (1.6, design 2026-12-01-gps-distance): the JS side of the
 * native WorkoutLocationService (modules/nokaru-rest-countdown).
 *
 * - **Opt-in per workout:** a switch on the type picker, remembered per type, off until first use.
 * - **First use:** an in-app disclosure always comes before the system prompt (§4), shown once per
 *   install and again after a denial. "Not now" never prompts.
 * - **Started only from the open app** (the live screen's Start or Resume); stopped on Pause, Finish,
 *   Discard and account wipe.
 * - **JS never sees a position:** the bridge carries a total and an accuracy state (Security §11.3).
 *   The kv keys here hold switches and a flag, nothing about where anyone was.
 */
import Storage from 'expo-sqlite/kv-store';
import { useEffect, useState } from 'react';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

import RestCountdown, { type NokaruRestCountdownModule, type WorkoutLocationSnapshot } from '../../../../modules/nokaru-rest-countdown';
import { serverHasGpsDistance } from '@/features/appConfig/appConfig';
import { typeName } from '../copy';
import { chronometerBase, type ActivityDraft, type ActivityType } from '../timer';
import { isGpsType, type GpsType } from './distance';

export const GPS_PREFS_KEY = 'activity.gps.byType';
export const GPS_DISCLOSED_KEY = 'activity.gps.disclosed';

type GpsModule = Pick<NokaruRestCountdownModule, 'startWorkoutLocation' | 'stopWorkoutLocation' | 'workoutDistance' | 'locationPermission' | 'addListener'>;

let native: GpsModule | null = Platform.OS === 'android' && process.env.NODE_ENV !== 'test' ? RestCountdown : null;
/** Tests swap in a fake module. */
export function setGpsModule(m: GpsModule | null): void {
  native = m;
}
export const gpsAvailable = (): boolean => native != null;

/** The switch is offered: an outdoor type, the module is linked, and the server stores the source. */
export const gpsOffered = (type: ActivityType): boolean => isGpsType(type) && native != null && serverHasGpsDistance();

// --- the per-type switch -------------------------------------------------------------------

function readPrefs(): Partial<Record<GpsType, boolean>> {
  try {
    const raw = Storage.getItemSync(GPS_PREFS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== 'object') return {};
    const out: Partial<Record<GpsType, boolean>> = {};
    for (const [k, on] of Object.entries(v)) if (isGpsType(k as ActivityType) && on === true) out[k as GpsType] = true;
    return out;
  } catch {
    return {};
  }
}

/** The last choice for this type; off until first use. */
export const gpsPreferred = (type: ActivityType): boolean => isGpsType(type) && readPrefs()[type] === true;

export function setGpsPreferred(type: ActivityType, on: boolean): void {
  if (!isGpsType(type)) return;
  const p = { ...readPrefs(), [type]: on };
  try {
    Storage.setItemSync(GPS_PREFS_KEY, JSON.stringify(p));
  } catch {
    // remembered for this run only
  }
}

// --- the disclosure and the system ask -------------------------------------------------------

export const disclosed = (): boolean => {
  try {
    return Storage.getItemSync(GPS_DISCLOSED_KEY) === '1';
  } catch {
    return false;
  }
};

function setDisclosed(on: boolean): void {
  try {
    if (on) Storage.setItemSync(GPS_DISCLOSED_KEY, '1');
    else Storage.removeItemSync(GPS_DISCLOSED_KEY);
  } catch {
    // shown again next time
  }
}

export type LocationGrant = 'precise' | 'approximate' | 'denied' | 'blocked';

/**
 * The system dialog, asked only after the disclosure's "Continue" (§4). FINE and COARSE together, so
 * the user picks precise or approximate. Never ACCESS_BACKGROUND_LOCATION. A denial clears the
 * disclosure flag, so it's shown again before any later ask.
 */
export async function askLocation(): Promise<LocationGrant> {
  setDisclosed(true);
  if (Platform.OS !== 'android') return 'denied';
  try {
    const FINE = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
    const COARSE = PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION;
    const r = await PermissionsAndroid.requestMultiple([FINE, COARSE]);
    if (r[FINE] === PermissionsAndroid.RESULTS.GRANTED) return 'precise';
    if (r[COARSE] === PermissionsAndroid.RESULTS.GRANTED) return 'approximate';
    setDisclosed(false);
    return r[FINE] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN || r[COARSE] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'denied';
  } catch {
    setDisclosed(false);
    return 'denied';
  }
}

/** Held now (no prompt): what the switch can do without asking. */
export function locationHeld(): 'none' | 'approximate' | 'precise' {
  try {
    return native?.locationPermission() ?? 'none';
  } catch {
    return 'none';
  }
}

/** Denied for good: there's no re-ask loop, only a way to the app's settings (§4). */
export const openAppSettings = (): void => {
  void Linking.openSettings().catch(() => undefined);
};

// --- start and stop --------------------------------------------------------------------------

/**
 * Start (or resume) GPS for this workout, from the open app only (Start or Resume on the live
 * screen). False when refused (no permission, not in the foreground, no module).
 */
export function startTracking(d: ActivityDraft, fresh: boolean, units: 'imperial' | 'metric', now: number): boolean {
  if (!native || !d.gps || !isGpsType(d.type)) return false;
  try {
    return native.startWorkoutLocation(fresh, d.type === 'ride', units === 'metric', chronometerBase(d, now), typeName(d.type));
  } catch {
    return false;
  }
}

/** Pause keeps the total for Resume; finish, discard and wipe drop it. */
export function stopTracking(keepTotal: boolean): void {
  if (!native) return;
  try {
    native.stopWorkoutLocation(keepTotal);
  } catch {
    // not running
  }
}

/** The total and accuracy now (no position). */
export function trackedNow(): WorkoutLocationSnapshot | null {
  if (!native) return null;
  try {
    return native.workoutDistance();
  } catch {
    return null;
  }
}

/** The live total and accuracy while the screen is open. */
export function useTracked(on: boolean): WorkoutLocationSnapshot | null {
  const [s, setS] = useState<WorkoutLocationSnapshot | null>(() => (on ? trackedNow() : null));
  useEffect(() => {
    if (!on || !native) return undefined;
    // The first value comes from useState; each accepted fix (and start/stop) sends the next
    let sub: { remove: () => void } | null = null;
    try {
      sub = native.addListener('onWorkoutLocation', setS);
    } catch {
      sub = null;
    }
    return () => sub?.remove();
  }, [on]);
  return s;
}
