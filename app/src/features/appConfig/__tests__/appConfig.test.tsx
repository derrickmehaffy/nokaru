/**
 * The minimum app version (docs/contracts/notices.md, GET /api/app-config): a build below
 * `minVersionCode` shows a calm "Update available" prompt linking to the latest GitHub Release.
 * Never forced; "Not now" puts it off for a day; the link is a constant, never server data.
 */
import { Linking } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import {
  APP_CONFIG_KEY,
  cacheFromOtherBuild,
  LATEST_RELEASE_URL,
  needsUpdate,
  refreshAppConfig,
  resetAppConfig,
  serverHasGymRepeats,
  serverHasLiftLibrary,
  serverHasLiveVariant,
  serverHasPastSetChanges,
  serverHasSetsPrecondition,
  serverHasTrainingPlans,
  serverHasClaudeFoodChanges, serverHasMaintenanceGoal, serverHasFoodProfileConnector, serverHasGoalConnector,
  FLAGS,
  NO_FLAGS,
  serverHas, serverHasPauses, serverHasBreakWrites, serverHasExportStream, serverHasDayTags, serverHasPackagePhoto,
  serverHasPreferences,
  serverHasVoiceControl,
  serverHasLiveCommands,
  serverHasTargetsVersion,
  serverHasStepRampCap,
  serverHasMcpRecipes,
  serverHasFoodProfile,
  serverHasMcpRecipesArea,
  serverHasEatingDisorderSafe,
  serverHasMcpWater,
  serverHasPushupRung,
  serverHasRecipeImportPhoto,
  serverHasAmountQuestions,
  serverHasRecipeImportUrl,
  serverHasRecipeSource,
  showUpdatePrompt,
  SNOOZE_MS,
  useAppConfig,
} from '../appConfig';
import { UpdatePrompt } from '../UpdatePrompt';

// The installed 1.1.0 is versionCode 2 (QA on #117): below any real minimum
const mockApp = { nativeBuildVersion: '2' as string | null, nativeApplicationVersion: '1.1.0' };
jest.mock('expo-application', () => ({
  __esModule: true,
  get nativeBuildVersion() {
    return mockApp.nativeBuildVersion;
  },
  get nativeApplicationVersion() {
    return mockApp.nativeApplicationVersion;
  },
}));

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
let nowMs: number;
let answer: { status: number; body: unknown } | 'offline';
let requests: { path: string; auth: string | null }[];

beforeEach(() => {
  nowMs = NOW;
  setClock(() => nowMs);
  mockApp.nativeBuildVersion = '2';
  answer = { status: 200, body: { minVersionCode: 10200 } };
  requests = [];
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    requests.push({ path: url.pathname, auth: new Headers(init.headers).get('Authorization') });
    if (answer === 'offline') throw new TypeError('Network request failed');
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  });
  setServerUrl('http://localhost:1337');
  resetAppConfig();
});
afterEach(() => setClock(null));

describe('the flag list (one per line, sorted)', () => {
  it('is sorted and has no repeats, so a new flag has one right place', () => {
    expect([...FLAGS]).toEqual([...new Set(FLAGS)].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
  });

  it('every flag is on only for a literal true from the server, and off in the reset', async () => {
    resetAppConfig();
    for (const f of FLAGS) expect(serverHas(f)).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, ...Object.fromEntries(FLAGS.map((f) => [f, true])) } };
    await refreshAppConfig({ force: true });
    for (const f of FLAGS) expect(serverHas(f)).toBe(true);
    answer = { status: 200, body: { minVersionCode: 10200, ...Object.fromEntries(FLAGS.map((f) => [f, 'true'])) } };
    await refreshAppConfig({ force: true });
    for (const f of FLAGS) expect(serverHas(f)).toBe(false);
  });
});

describe('logic', () => {
  it('prompts only a known build below a set minimum', () => {
    expect(needsUpdate(2, 10200)).toBe(true);
    expect(needsUpdate(10200, 10200)).toBe(false);
    expect(needsUpdate(10300, 10200)).toBe(false);
    expect(needsUpdate(null, 10200)).toBe(false);
    expect(needsUpdate(2, null)).toBe(false);
  });

  it('"Not now" hides it for a day, then it comes back', () => {
    const s = { minVersionCode: 10200, snoozedAt: NOW };
    expect(showUpdatePrompt(2, s, NOW + SNOOZE_MS - 1)).toBe(false);
    expect(showUpdatePrompt(2, s, NOW + SNOOZE_MS)).toBe(true);
    expect(showUpdatePrompt(2, { ...s, snoozedAt: null }, NOW)).toBe(true);
  });
});

describe('refreshAppConfig', () => {
  it('reads the public endpoint without a token, ignores unknown keys, and caches', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, somethingNew: true } };
    await refreshAppConfig();
    expect(requests).toEqual([{ path: '/api/app-config', auth: null }]);
    expect(useAppConfig.getState().minVersionCode).toBe(10200);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toEqual({ minVersionCode: 10200, ...NO_FLAGS, fetchedAt: NOW, cachedFor: 2 });
  });

  it('gymHrPatch only when the server says exactly true (activity.md §2; QA 2 on #357)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, gymHrPatch: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().gymHrPatch).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ gymHrPatch: true });
    answer = { status: 200, body: { minVersionCode: 10200, gymHrPatch: 'true' } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().gymHrPatch).toBe(false);
  });

  it('receiptPhoto only when the server says exactly true (photo.md, receipts)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, receiptPhoto: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().receiptPhoto).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ receiptPhoto: true });
    answer = { status: 200, body: { minVersionCode: 10200, receiptPhoto: 1 } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().receiptPhoto).toBe(false);
  });

  it('gymPlates only when the server says exactly true (gym.md, "Plates")', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, gymPlates: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().gymPlates).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ gymPlates: true });
    for (const odd of ['true', 1, null, { on: true }]) {
      answer = { status: 200, body: { minVersionCode: 10200, gymPlates: odd } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState()).toMatchObject({ minVersionCode: 10200, gymPlates: false });
    }
    // An older server that doesn't send it
    answer = { status: 200, body: { minVersionCode: 10200 } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().gymPlates).toBe(false);
  });

  it('userRecipes: read back from the cache only when literally true, and reset clears it (QA 2)', () => {
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, userRecipes: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().userRecipes);
        mod.resetAppConfig();
        loaded.push(mod.useAppConfig.getState().userRecipes);
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('receiptPhoto: read back from the cache only when literally true, and reset clears it (QA 2 on #398)', () => {
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, receiptPhoto: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().receiptPhoto);
        mod.resetAppConfig();
        loaded.push(mod.useAppConfig.getState().receiptPhoto);
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('gpsDistance only when the server says exactly true, and from the cache only when literally true (activity.md §1a)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, gpsDistance: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().gpsDistance).toBe(true);
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, gpsDistance: v } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().gpsDistance).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, gpsDistance: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().gpsDistance);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('sessionEffort only when the server says exactly true, and from the cache only when literally true (session-effort.md §3)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, sessionEffort: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().sessionEffort).toBe(true);
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, sessionEffort: v } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().sessionEffort).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, sessionEffort: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().sessionEffort);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('sleepNights only when the server says exactly true, and from the cache only when literally true (sleep.md §5)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, sleepNights: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().sleepNights).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ sleepNights: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, sleepNights: v } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().sleepNights).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, sleepNights: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().sleepNights);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('liftLibrary only when the server says exactly true, and from the cache only when literally true (gym.md "App switch")', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, liftLibrary: true } };
    await refreshAppConfig();
    expect(serverHasLiftLibrary()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ liftLibrary: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, liftLibrary: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasLiftLibrary()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, liftLibrary: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().liftLibrary);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('voiceControl only when the server says exactly true, and from the cache only when literally true (mcp-voice-control.md §9)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, voiceControl: true } };
    await refreshAppConfig();
    expect(serverHasVoiceControl()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ voiceControl: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, voiceControl: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasVoiceControl()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, voiceControl: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().voiceControl);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('liveVariant only when the server says exactly true, and from the cache only when literally true (mcp-live-gym.md §2 variant)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, liveVariant: true } };
    await refreshAppConfig();
    expect(serverHasLiveVariant()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ liveVariant: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, liveVariant: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasLiveVariant()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, liveVariant: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().liveVariant);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('pastSetChanges only when the server says exactly true, and from the cache only when literally true (mcp-past-sets.md §4)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, pastSetChanges: true } };
    await refreshAppConfig();
    expect(serverHasPastSetChanges()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ pastSetChanges: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, pastSetChanges: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasPastSetChanges()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, pastSetChanges: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().pastSetChanges);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('setsPrecondition only when the server says exactly true, and from the cache only when literally true (gym.md workout-sessions setsRev)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, setsPrecondition: true } };
    await refreshAppConfig();
    expect(serverHasSetsPrecondition()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ setsPrecondition: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, setsPrecondition: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasSetsPrecondition()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, setsPrecondition: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().setsPrecondition);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('trainingPlans only when the server says exactly true, and from the cache only when literally true (training-plans.md §7)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, trainingPlans: true } };
    await refreshAppConfig();
    expect(serverHasTrainingPlans()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ trainingPlans: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, trainingPlans: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasTrainingPlans()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, trainingPlans: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().trainingPlans);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('claudeFoodChanges only when the server says exactly true, and from the cache only when literally true (mcp-food-tools.md §5)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, claudeFoodChanges: true } };
    await refreshAppConfig();
    expect(serverHasClaudeFoodChanges()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ claudeFoodChanges: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, claudeFoodChanges: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasClaudeFoodChanges()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, claudeFoodChanges: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().claudeFoodChanges);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('preferences only when the server says exactly true, and from the cache only when literally true (preferences.md §7)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, preferences: true } };
    await refreshAppConfig();
    expect(serverHasPreferences()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ preferences: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, preferences: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasPreferences()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, preferences: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().preferences);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('maintenanceGoal only when the server says exactly true, and from the cache only when literally true (maintenance.md §5)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, maintenanceGoal: true } };
    await refreshAppConfig();
    expect(serverHasMaintenanceGoal()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ maintenanceGoal: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, maintenanceGoal: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasMaintenanceGoal()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, maintenanceGoal: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().maintenanceGoal);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('packagePhoto only when the server says exactly true, and from the cache only when literally true (package-photos.md §1)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, packagePhoto: true } };
    await refreshAppConfig();
    expect(serverHasPackagePhoto()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ packagePhoto: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, packagePhoto: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasPackagePhoto()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, packagePhoto: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().packagePhoto);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });


  it('dayTags only when the server says exactly true, and from the cache only when literally true (day-tags.md, P15)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, dayTags: true } };
    await refreshAppConfig();
    expect(serverHasDayTags()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ dayTags: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, dayTags: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasDayTags()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, dayTags: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().dayTags);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });


  it('exportStream only when the server says exactly true, and from the cache only when literally true (profile.md, exportStream)', async () => {
    expect(serverHasExportStream()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, exportStream: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().exportStream).toBe(true);
    expect(serverHasExportStream()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ exportStream: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, exportStream: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasExportStream()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, exportStream: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().exportStream);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('foodProfileConnector only when the server says exactly true, and from the cache only when literally true (mcp-food-profile.md §1)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, foodProfileConnector: true } };
    await refreshAppConfig();
    expect(serverHasFoodProfileConnector()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ foodProfileConnector: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, foodProfileConnector: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasFoodProfileConnector()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, foodProfileConnector: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().foodProfileConnector);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('goalConnector only when the server says exactly true, and from the cache only when literally true (mcp-set-goal.md §1)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, goalConnector: true } };
    await refreshAppConfig();
    expect(serverHasGoalConnector()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ goalConnector: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, goalConnector: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasGoalConnector()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, goalConnector: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().goalConnector);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('pauses only when the server says exactly true, and from the cache only when literally true (pauses.md §1)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, pauses: true } };
    await refreshAppConfig();
    expect(serverHasPauses()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ pauses: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, pauses: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasPauses()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, pauses: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().pauses);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('breakWrites only when the server says exactly true, and from the cache only when literally true (mcp-plan-break.md §1)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, breakWrites: true } };
    await refreshAppConfig();
    expect(serverHasBreakWrites()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ breakWrites: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, breakWrites: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasBreakWrites()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, breakWrites: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().breakWrites);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('bodyMeasurements only when the server says exactly true, and from the cache only when literally true (body-measurements.md, P10)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, bodyMeasurements: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().bodyMeasurements).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ bodyMeasurements: true });
    for (const v of [1, 'true', {}, null]) {
      answer = { status: 200, body: { minVersionCode: 10200, bodyMeasurements: v } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().bodyMeasurements).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, bodyMeasurements: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().bodyMeasurements);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('gymRepeats only when the server says exactly true, and from the cache only when literally true (gym-repeats.md §6)', async () => {
    expect(serverHasGymRepeats()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, gymRepeats: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().gymRepeats).toBe(true);
    expect(serverHasGymRepeats()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ gymRepeats: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, gymRepeats: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasGymRepeats()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, gymRepeats: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().gymRepeats);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('liveCommands only when the server says exactly true, and from the cache only when literally true (mcp-live-gym.md)', async () => {
    expect(serverHasLiveCommands()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, liveCommands: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().liveCommands).toBe(true);
    expect(serverHasLiveCommands()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ liveCommands: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, liveCommands: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasLiveCommands()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, liveCommands: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().liveCommands);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('targetsVersion only when the server says exactly true, and from the cache only when literally true (targets-v2.md §6)', async () => {
    expect(serverHasTargetsVersion()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, targetsVersion: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().targetsVersion).toBe(true);
    expect(serverHasTargetsVersion()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ targetsVersion: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, targetsVersion: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasTargetsVersion()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, targetsVersion: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().targetsVersion);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('stepRampCap only when the server says exactly true, and from the cache only when literally true (profile.md stepRampCap)', async () => {
    expect(serverHasStepRampCap()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, stepRampCap: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().stepRampCap).toBe(true);
    expect(serverHasStepRampCap()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ stepRampCap: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, stepRampCap: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasStepRampCap()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, stepRampCap: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().stepRampCap);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('mcpRecipes only when the server says exactly true, and from the cache only when literally true (#650 recipe writes)', async () => {
    expect(serverHasMcpRecipes()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, mcpRecipes: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().mcpRecipes).toBe(true);
    expect(serverHasMcpRecipes()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ mcpRecipes: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, mcpRecipes: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasMcpRecipes()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, mcpRecipes: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().mcpRecipes);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('mcpRecipesArea only when the server says exactly true, and from the cache only when literally true (#627 recipes area)', async () => {
    expect(serverHasMcpRecipesArea()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, mcpRecipesArea: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().mcpRecipesArea).toBe(true);
    expect(serverHasMcpRecipesArea()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ mcpRecipesArea: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, mcpRecipesArea: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasMcpRecipesArea()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, mcpRecipesArea: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().mcpRecipesArea);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('foodProfile only when the server says exactly true, and from the cache only when literally true (food-profile.md §6)', async () => {
    expect(serverHasFoodProfile()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, foodProfile: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().foodProfile).toBe(true);
    expect(serverHasFoodProfile()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ foodProfile: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, foodProfile: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasFoodProfile()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, foodProfile: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().foodProfile);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('eatingDisorderSafe only when the server says exactly true, and from the cache only when literally true (profile.md eatingDisorderSafe, #579)', async () => {
    expect(serverHasEatingDisorderSafe()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, eatingDisorderSafe: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().eatingDisorderSafe).toBe(true);
    expect(serverHasEatingDisorderSafe()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ eatingDisorderSafe: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, eatingDisorderSafe: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasEatingDisorderSafe()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, eatingDisorderSafe: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().eatingDisorderSafe);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });

  it('mcpWater only when the server says exactly true, fresh and cached (mcp-write.md req. 22)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, mcpWater: true } };
    await refreshAppConfig();
    expect(serverHasMcpWater()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ mcpWater: true });
    for (const odd of ['true', 1, {}, null]) {
      resetAppConfig();
      answer = { status: 200, body: { minVersionCode: 10200, mcpWater: odd } };
      await refreshAppConfig({ force: true });
      expect(serverHasMcpWater()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, mcpWater: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.serverHasMcpWater());
        mod.resetAppConfig();
        loaded.push(mod.serverHasMcpWater());
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('pushupRung only when the server says exactly true, and from the cache only when literally true (profile.md, pushupRung)', async () => {
    expect(serverHasPushupRung()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, pushupRung: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().pushupRung).toBe(true);
    expect(serverHasPushupRung()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ pushupRung: true });
    for (const v of [1, 'true', {}, null, undefined]) {
      answer = { status: 200, body: { minVersionCode: 10200, pushupRung: v } };
      await refreshAppConfig({ force: true });
      expect(serverHasPushupRung()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, pushupRung: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().pushupRung);
      });
    }
    expect(loaded).toEqual([true, false, false, false]);
  });


  it('recipeImportPhoto only when the server says exactly true, and counts only with userRecipes (recipe import design)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, recipeImportPhoto: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().recipeImportPhoto).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ recipeImportPhoto: true });
    // Without My recipes there's nothing to import into
    expect(serverHasRecipeImportPhoto()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, userRecipes: true, recipeImportPhoto: true } };
    await refreshAppConfig({ force: true });
    expect(serverHasRecipeImportPhoto()).toBe(true);
    for (const odd of ['true', 1, null, { photo: true }]) {
      answer = { status: 200, body: { minVersionCode: 10200, userRecipes: true, recipeImportPhoto: odd } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().recipeImportPhoto).toBe(false);
      expect(serverHasRecipeImportPhoto()).toBe(false);
    }
  });

  it('recipeImportPhoto: read back from the cache only when literally true, and reset clears it', () => {
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, recipeImportPhoto: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().recipeImportPhoto);
        mod.resetAppConfig();
        loaded.push(mod.useAppConfig.getState().recipeImportPhoto);
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('recipeImportUrl only when the server says exactly true, and counts only with userRecipes (recipe import design)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, recipeImportUrl: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().recipeImportUrl).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ recipeImportUrl: true });
    // Without My recipes there's nothing to import into
    expect(serverHasRecipeImportUrl()).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, userRecipes: true, recipeImportUrl: true } };
    await refreshAppConfig({ force: true });
    expect(serverHasRecipeImportUrl()).toBe(true);
    for (const odd of ['true', 1, null, { link: true }]) {
      answer = { status: 200, body: { minVersionCode: 10200, userRecipes: true, recipeImportUrl: odd } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().recipeImportUrl).toBe(false);
      expect(serverHasRecipeImportUrl()).toBe(false);
    }
  });

  it('recipeImportUrl: read back from the cache only when literally true, and reset clears it', () => {
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, recipeImportUrl: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().recipeImportUrl);
        mod.resetAppConfig();
        loaded.push(mod.useAppConfig.getState().recipeImportUrl);
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('amountQuestions only when the server says exactly true, fresh and cached (portion-questions.md §3)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, amountQuestions: true } };
    await refreshAppConfig();
    expect(serverHasAmountQuestions()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ amountQuestions: true });
    for (const odd of ['true', 1, {}, null]) {
      resetAppConfig();
      answer = { status: 200, body: { minVersionCode: 10200, amountQuestions: odd } };
      await refreshAppConfig({ force: true });
      expect(serverHasAmountQuestions()).toBe(false);
    }
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, amountQuestions: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.serverHasAmountQuestions());
        mod.resetAppConfig();
        loaded.push(mod.serverHasAmountQuestions());
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('a recipe source is stored with either import flag (recipe-import.md §1)', () => {
    useAppConfig.setState({ userRecipes: true, recipeImportPhoto: false, recipeImportUrl: false });
    expect(serverHasRecipeSource()).toBe(false);
    useAppConfig.setState({ recipeImportUrl: true });
    expect(serverHasRecipeSource()).toBe(true);
    useAppConfig.setState({ recipeImportUrl: false, recipeImportPhoto: true });
    expect(serverHasRecipeSource()).toBe(true);
    useAppConfig.setState({ userRecipes: false });
    expect(serverHasRecipeSource()).toBe(false);
  });

  it('barcodeLookup only when the server says exactly true (foods-barcode.md §5)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, barcodeLookup: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().barcodeLookup).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ barcodeLookup: true });
    answer = { status: 200, body: { minVersionCode: 10200, barcodeLookup: 'true' } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().barcodeLookup).toBe(false);
  });

  it('barcodeLookup: read back from the cache only when literally true, and reset clears it', () => {
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', 1, undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, barcodeLookup: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().barcodeLookup);
        mod.resetAppConfig();
        loaded.push(mod.useAppConfig.getState().barcodeLookup);
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false, false, false]);
  });

  it('gymPlates: read back from the cache on start, and reset clears it', () => {
    const loaded: boolean[] = [];
    for (const cached of [true, 'true', undefined]) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const KV = (require('expo-sqlite/kv-store') as { default: typeof Storage }).default;
        KV.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, gymPlates: cached, fetchedAt: NOW }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a fresh require
        const mod = require('../appConfig') as typeof import('../appConfig');
        loaded.push(mod.useAppConfig.getState().gymPlates);
        mod.resetAppConfig();
        loaded.push(mod.useAppConfig.getState().gymPlates);
      });
    }
    expect(loaded).toEqual([true, false, false, false, false, false]);
  });

  it('userRecipes only when the server says exactly true (user-recipes.md §7; QA 1)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, userRecipes: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().userRecipes).toBe(true);
    for (const v of [1, 'true', {}]) {
      answer = { status: 200, body: { minVersionCode: 10200, userRecipes: v } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().userRecipes).toBe(false);
    }
  });

  it('reads and caches myFoods: true only when the server says exactly true (my-foods.md §6)', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, myFoods: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().myFoods).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ myFoods: true });
    answer = { status: 200, body: { minVersionCode: 10200, myFoods: 'yes' } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().myFoods).toBe(false);
  });

  it('reads and caches the connector address: a string, or null when the connector is off', async () => {
    answer = { status: 200, body: { minVersionCode: 10200, connectorUrl: 'https://api.nokaru.app/api/fitness/mcp' } };
    await refreshAppConfig();
    expect(useAppConfig.getState().connectorUrl).toBe('https://api.nokaru.app/api/fitness/mcp');
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ connectorUrl: 'https://api.nokaru.app/api/fitness/mcp' });
    answer = { status: 200, body: { minVersionCode: 10200, connectorUrl: null } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().connectorUrl).toBeNull();
  });

  it('a connector address of the wrong type is ignored without losing the minimum version', async () => {
    for (const odd of [42, { url: 'x' }, ['https://api.nokaru.app/mcp'], true]) {
      answer = { status: 200, body: { minVersionCode: 10200, connectorUrl: odd } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState()).toMatchObject({ minVersionCode: 10200, connectorUrl: undefined });
    }
    // An older server that doesn't send it
    answer = { status: 200, body: { minVersionCode: 10300 } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState()).toMatchObject({ minVersionCode: 10300, connectorUrl: undefined });
  });

  it('myFoods: on only when the server says true; off for an older server or any other value', async () => {
    expect(useAppConfig.getState().myFoods).toBe(false);
    answer = { status: 200, body: { minVersionCode: 10200, myFoods: true } };
    await refreshAppConfig();
    expect(useAppConfig.getState().myFoods).toBe(true);
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ myFoods: true });
    for (const odd of ['true', 1, null, { on: true }]) {
      answer = { status: 200, body: { minVersionCode: 10200, myFoods: odd } };
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState()).toMatchObject({ minVersionCode: 10200, myFoods: false });
    }
    answer = { status: 200, body: { minVersionCode: 10200 } };
    await refreshAppConfig({ force: true });
    expect(useAppConfig.getState().myFoods).toBe(false);
  });

  it('null means no minimum', async () => {
    answer = { status: 200, body: { minVersionCode: null } };
    await refreshAppConfig();
    expect(useAppConfig.getState().minVersionCode).toBeNull();
  });

  it('a failure or a bad answer keeps the cached value; at most every 15 minutes', async () => {
    await refreshAppConfig();
    for (const a of ['offline', { status: 500, body: {} }, { status: 200, body: { minVersionCode: '10300' } }, { status: 403, body: {} }] as const) {
      answer = a;
      await refreshAppConfig({ force: true });
      expect(useAppConfig.getState().minVersionCode).toBe(10200);
    }
    const n = requests.length;
    answer = { status: 200, body: { minVersionCode: 1 } };
    await refreshAppConfig();
    expect(requests).toHaveLength(n);
  });
});

describe('after an upgrade', () => {
  it('cacheFromOtherBuild: another build, or an older cache without the field; never for an unknown build', () => {
    expect(cacheFromOtherBuild(10300, 10400)).toBe(true);
    expect(cacheFromOtherBuild(null, 10400)).toBe(true);
    expect(cacheFromOtherBuild(10400, 10400)).toBe(false);
    expect(cacheFromOtherBuild(10300, null)).toBe(false);
    expect(cacheFromOtherBuild(null, null)).toBe(false);
  });

  it('a cache written by the previous build is read again at once, not after 15 minutes, and then throttles as usual', async () => {
    mockApp.nativeBuildVersion = '10300';
    answer = { status: 200, body: { minVersionCode: 10200 } };
    await refreshAppConfig();
    expect(useAppConfig.getState()).toMatchObject({ activities: false, cachedFor: 10300 });
    expect(requests).toHaveLength(1);

    // The upgrade: a minute later, same cache, new build; the server now announces a flag
    mockApp.nativeBuildVersion = '10400';
    nowMs = NOW + 60_000;
    answer = { status: 200, body: { minVersionCode: 10200, activities: true } };
    await refreshAppConfig();
    expect(requests).toHaveLength(2);
    expect(useAppConfig.getState()).toMatchObject({ activities: true, cachedFor: 10400 });
    expect(JSON.parse(Storage.getItemSync(APP_CONFIG_KEY) as string)).toMatchObject({ activities: true, cachedFor: 10400 });

    // Now the cache is this build's: the 15-minute throttle applies again
    nowMs = NOW + 2 * 60_000;
    await refreshAppConfig();
    expect(requests).toHaveLength(2);
  });

  it('a cache from before this change (no cachedFor) is read again at once', async () => {
    Storage.setItemSync(APP_CONFIG_KEY, JSON.stringify({ minVersionCode: 10200, myFoods: false, activities: false, fetchedAt: NOW }));
    useAppConfig.setState({ fetchedAt: NOW, cachedFor: null });
    mockApp.nativeBuildVersion = '10400';
    nowMs = NOW + 60_000;
    await refreshAppConfig();
    expect(requests).toHaveLength(1);
  });

  it('offline after an upgrade keeps the old cache and tries again on the next refresh', async () => {
    mockApp.nativeBuildVersion = '10300';
    await refreshAppConfig();
    mockApp.nativeBuildVersion = '10400';
    nowMs = NOW + 60_000;
    answer = 'offline';
    await refreshAppConfig();
    expect(useAppConfig.getState()).toMatchObject({ minVersionCode: 10200, cachedFor: 10300 });
    answer = { status: 200, body: { minVersionCode: 10200, activities: true } };
    nowMs = NOW + 2 * 60_000;
    await refreshAppConfig();
    expect(useAppConfig.getState()).toMatchObject({ activities: true, cachedFor: 10400 });
    expect(requests).toHaveLength(3);
  });

  it('an unknown build keeps the usual throttle', async () => {
    mockApp.nativeBuildVersion = null;
    await refreshAppConfig();
    nowMs = NOW + 60_000;
    await refreshAppConfig();
    expect(requests).toHaveLength(1);
  });
});

describe('UpdatePrompt', () => {
  const renderIt = (el: React.ReactElement) => render(<ThemeProvider>{el}</ThemeProvider>);

  it('shows on an old build, opens the latest release (a constant), and "Not now" puts it off', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderIt(<UpdatePrompt />);
    expect(await screen.findByText('Update available')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('link', { name: 'Get the update: opens the latest release in your browser' }));
    expect(open).toHaveBeenCalledWith(LATEST_RELEASE_URL);
    expect(LATEST_RELEASE_URL).toBe('https://github.com/derrickmehaffy/nokaru/releases/latest');
    await fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText('Update available')).toBeNull();
    open.mockRestore();
  });

  it('About shows it without "Not now", even when Today put it off', async () => {
    await refreshAppConfig();
    useAppConfig.setState({ snoozedAt: NOW });
    await renderIt(<UpdatePrompt snoozable={false} />);
    expect(screen.getByText('Update available')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
  });

  it('a current build, or an unknown one, sees nothing', async () => {
    mockApp.nativeBuildVersion = '10200';
    await renderIt(<UpdatePrompt />);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(screen.queryByTestId('update-prompt')).toBeNull();
    mockApp.nativeBuildVersion = null;
    await renderIt(<UpdatePrompt />);
    expect(screen.queryByTestId('update-prompt')).toBeNull();
  });
});
