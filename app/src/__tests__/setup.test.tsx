import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { lbToKg, localDateOf } from '@nokaru/shared';

import Setup1 from '@/app/setup/1';
import Setup2 from '@/app/setup/2';
import Setup3 from '@/app/setup/3';
import { AuthGate } from '@/auth/gate';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { outbox, weightEntries } from '@/data/schema';
import { START_SEEDED_KEY } from '@/features/progress/logic';
import { device, deviceTimeZone, issuesToFieldErrors } from '@/setup/profile';
import { PROFILE_PATCH_KEY } from '@/state/profilePatch';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { missingScrollY, useSetupDraft } from '@/state/setupDraft';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
const secure = SecureStore as unknown as { __store: Map<string, string> };

// The fictional sample user (constraints.md); never a real person's stats.
const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
// `formulaBasis` is the app's name for the sample user's calorie-formula basis ('average').
const SAMPLE = {
  formulaBasis: 'average',
  birthDate: '2003-11-23',
  heightCm: 191,
  weightKg: 72,
  activityLevel: 'sedentary',
  goalWeightKg: 54,
} as const;

type Handler = (body: unknown) => Response | Promise<Response>;
let handlers: Record<string, Handler>;
const calls: { method: string; path: string; body: unknown }[] = [];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  const h = handlers[`${method} ${url.pathname}`];
  return h ? h(body) : json(404, {});
});

const putCalls = () => calls.filter((c) => c.method === 'PUT' && c.path === '/api/me/profile');
/** What the fake server holds; GET /api/me answers it. */
let serverProfile: object | null = null;
const savedProfile = (body: unknown) => {
  serverProfile = {
    ...(body as { data: object }).data,
    documentId: 'prof1',
    favoriteRecipes: [],
    updatedAt: '2026-11-28T12:00:00.000Z',
  };
  return serverProfile;
};

let db: Db;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <AuthGate>
          <Stack screenOptions={{ headerShown: false }} />
        </AuthGate>
      </DbProvider>
    </ThemeProvider>
  );
}

const routes = {
  _layout: Root,
  '(tabs)/index': () => <Text>Today screen</Text>,
  'setup/1': Setup1,
  'setup/2': Setup2,
  'setup/3': Setup3,
};

/** Signed in as a Member without a profile: the gate sends us to setup. */
async function startSetup(initialUrl = '/setup/1') {
  await renderRouter(routes, { initialUrl });
  await waitFor(() => expect(useAuth.getState().status).toBe('needsSetup'));
}

const continueButton = () => screen.getByRole('button', { name: 'Continue' });
/** Step 2's Continue leads to the reminders step, whose Finish saves the profile. */
async function finishButton() {
  if (screen.queryByTestId('setup-2')) {
    await fireEvent.press(continueButton());
    await screen.findByTestId('setup-3');
  }
  return screen.getByRole('button', { name: 'Finish' });
}

async function pickBirthDate(month: string, day: string, year: string) {
  await fireEvent.press(screen.getByRole('button', { name: /^Birth date/ }));
  await fireEvent.press(await screen.findByRole('radio', { name: month }));
  await fireEvent.changeText(screen.getByLabelText('Day'), day);
  await fireEvent.changeText(screen.getByLabelText('Year'), year);
  await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
}

/** The sample user's values in metric, so they're exact (191 cm, 72 kg, 54 kg). */
async function fillSampleUser() {
  await fireEvent.press(screen.getByRole('radio', { name: 'Metric units' }));
  await fireEvent.changeText(screen.getByLabelText('Height in centimetres'), String(SAMPLE.heightCm));
  await pickBirthDate('November', '23', '2003');
  await fireEvent.press(screen.getByRole('radio', { name: 'In between (average)' }));
  await fireEvent.press(screen.getByRole('radio', { name: /^Mostly sitting/ }));
  await fireEvent.press(continueButton());
  await waitFor(() => expect(screen).toHavePathname('/setup/2'));
  await fireEvent.changeText(screen.getByLabelText('Starting weight in kilograms'), String(SAMPLE.weightKg));
  await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), String(SAMPLE.goalWeightKg));
}

/** Seeds a complete step 1 straight into the draft (for the step 2 tests). */
function seedAboutYou() {
  useSetupDraft.setState({
    units: 'metric',
    heightCmText: '191',
    heightCm: SAMPLE.heightCm,
    birthDate: SAMPLE.birthDate,
    formulaBasis: SAMPLE.formulaBasis,
    activityLevel: SAMPLE.activityLevel,
  });
}

let tzSpy: jest.SpyInstance | null = null;
const NOW_ISO = '2026-11-28T12:00:00.000Z';

beforeEach(() => {
  db = createMemoryDb();
  Storage.removeItemSync(START_SEEDED_KEY);
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  Storage.removeItemSync(ME_CACHE_KEY);
  calls.length = 0;
  handlers = {
    'GET /api/me': () => json(200, { user: SAM, role: 'Member', profile: serverProfile }),
  };
  serverProfile = null;
  fetchMock.mockClear();
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  setServerUrl('http://localhost:1337');
  // Noon UTC on 2026-11-28: the 28th from −11 to +11, the 29th in Auckland (+13).
  setClock(() => Date.parse(NOW_ISO));
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
  useSetupDraft.getState().reset();
});

afterEach(() => {
  setClock(null);
  tzSpy?.mockRestore();
  tzSpy = null;
});

describe('setup', () => {
  it('Continue disabled until height, birth date, formula basis and usual day are set', async () => {
    await startSetup();
    expect(await screen.findByText('About you')).toBeOnTheScreen();
    // Imperial is the default.
    expect(screen.getByRole('radio', { name: 'Imperial units' })).toBeChecked();

    expect(continueButton()).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Height, feet'), '6');
    await fireEvent.changeText(screen.getByLabelText('Height, inches'), '3');
    expect(continueButton()).toBeDisabled();
    await pickBirthDate('November', '23', '2003');
    expect(screen.getByRole('button', { name: /^Birth date, 23 November 2003/ })).toBeOnTheScreen();
    expect(continueButton()).toBeDisabled();
    await fireEvent.press(screen.getByRole('radio', { name: 'In between (average)' }));
    expect(continueButton()).toBeDisabled();
    await fireEvent.press(screen.getByRole('radio', { name: /^Mostly sitting/ }));
    expect(continueButton()).toBeEnabled();

    // Stored metric, whole cm (ruling I1): 6′ 3″ is 191 cm.
    expect(useSetupDraft.getState()).toMatchObject({
      heightCm: 191,
      birthDate: '2003-11-23',
      formulaBasis: 'average',
      activityLevel: 'sedentary',
    });

    // An out-of-range height disables it again.
    await fireEvent.changeText(screen.getByLabelText('Height, feet'), '2');
    expect(continueButton()).toBeDisabled();
  });

  it("with the sample user's values the reveal shows 1,560 kcal and 95 g", async () => {
    await startSetup();
    await screen.findByText('About you');
    await fillSampleUser();

    expect(await screen.findByText('1,560')).toBeOnTheScreen();
    expect(screen.getByText('95')).toBeOnTheScreen();
    // proteinDayFor(95) = floor5(0.85 × 95) = 80.
    expect(screen.getByText(/80 g counts as a protein day/)).toBeOnTheScreen();
    expect(screen.getByText(/A moderate deficit below a mostly sitting day/)).toBeOnTheScreen();
    // Steps have no number yet: "Your baseline" (cover) or "Baseline" (inner panel).
    expect(screen.getByText(/Baseline$/i)).toBeOnTheScreen();
    expect(continueButton()).toBeEnabled();
  });

  it('imperial input 6′3″ shows 1,560 kcal and 95 g', async () => {
    await startSetup();
    await fireEvent.changeText(await screen.findByLabelText('Height, feet'), '6');
    await fireEvent.changeText(screen.getByLabelText('Height, inches'), '3');
    await pickBirthDate('November', '23', '2003');
    await fireEvent.press(screen.getByRole('radio', { name: 'In between (average)' }));
    await fireEvent.press(screen.getByRole('radio', { name: /^Mostly sitting/ }));
    await fireEvent.press(continueButton());
    await waitFor(() => expect(screen).toHavePathname('/setup/2'));
    // 72 kg and 54 kg in pounds, as a person would type them.
    await fireEvent.changeText(screen.getByLabelText('Starting weight in pounds'), '158.7');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in pounds'), '119');

    expect(await screen.findByText('1,560')).toBeOnTheScreen();
    expect(screen.getByText('95')).toBeOnTheScreen();
  });

  it('a goal at or above the start weight shows a note and Continue stays enabled', async () => {
    seedAboutYou();
    await startSetup('/setup/2');
    const note = 'Your goal is at or above your start weight. Targets here are for losing weight.';
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '64');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '66');
    expect(screen.getByText(note)).toBeOnTheScreen();
    expect(continueButton()).toBeEnabled();

    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '64');
    expect(screen.getByText(note)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '59');
    expect(screen.queryByText(note)).toBeNull();
  });

  it('timezone is saved from the device', async () => {
    // The device's Intl reports Pacific/Auckland.
    tzSpy = jest.spyOn(device, 'resolvedTimeZone').mockReturnValue('Pacific/Auckland');
    handlers['PUT /api/me/profile'] = (body) => json(200, savedProfile(body));

    seedAboutYou();
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    await fireEvent.press(await finishButton());

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(screen.getByText('Today screen')).toBeOnTheScreen();
    expect(putCalls()).toHaveLength(1);
    expect(putCalls()[0].body).toEqual({
      data: {
        heightCm: 191,
        birthDate: '2003-11-23',
        // formulaBasis only: never the deprecated `sex`.
        formulaBasis: 'average',
        activityLevel: 'sedentary',
        startWeightKg: 72,
        goalWeightKg: 54,
        // Noon UTC on the 28th is already the 29th in Auckland.
        startDate: '2026-11-29',
        units: 'metric',
        timezone: 'Pacific/Auckland',
        theme: 'dark',
      },
    });
    // The gate's cached /api/me now has a profile, and the draft is cleared.
    expect(JSON.parse(Storage.getItemSync(ME_CACHE_KEY) ?? 'null')).toEqual({ role: 'Member', hasProfile: true });
    expect(useAuth.getState().status).toBe('member');
    expect(useSetupDraft.getState().startWeightKg).toBeNull();
    // The background /api/me refresh agrees: still on the tabs.
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/me').length).toBeGreaterThanOrEqual(2));
    expect(screen).toHavePathname('/');
  });

  it('the start weigh-in is dated in the device zone: noon UTC on the 28th is the 29th in Auckland', async () => {
    tzSpy = jest.spyOn(device, 'resolvedTimeZone').mockReturnValue('Pacific/Auckland');
    handlers['PUT /api/me/profile'] = (body) => json(200, savedProfile(body));
    seedAboutYou();
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    await fireEvent.press(await finishButton());
    await waitFor(() => expect(screen).toHavePathname('/'));
    await waitFor(() => expect(db.select().from(weightEntries).all()).toHaveLength(1));
    expect(db.select().from(weightEntries).all()[0]).toMatchObject({ weightKg: 72, localDate: '2026-11-29' });
  });

  it('the start weight becomes the first weigh-in, only once', async () => {
    handlers['PUT /api/me/profile'] = (body) => json(200, savedProfile(body));
    const finishWith = async (startLb: string) => {
      seedAboutYou();
      useSetupDraft.getState().setUnits('imperial');
      await startSetup('/setup/2');
      await fireEvent.changeText(await screen.findByLabelText('Starting weight in pounds'), startLb);
      await fireEvent.changeText(screen.getByLabelText('Goal weight in pounds'), '119');
      await fireEvent.press(await finishButton());
      await waitFor(() => expect(screen).toHavePathname('/'));
    };
    await finishWith('159.1');
    const rows = db.select().from(weightEntries).all();
    expect(rows).toHaveLength(1);
    // The device's own date at the pinned clock (setup/2 dates it in deviceTimeZone()).
    const today = localDateOf(new Date(NOW_ISO), deviceTimeZone());
    expect(rows[0]).toMatchObject({ weightKg: lbToKg(159.1), localDate: today, source: 'manual', externalId: null });
    expect(db.select().from(outbox).all()).toEqual([
      expect.objectContaining({ entity: 'weight_entries', op: 'create', clientId: rows[0].clientId }),
    ]);

    // Setup runs again (e.g. the profile went missing): no second weigh-in.
    serverProfile = null;
    useAuth.getState().reset();
    useSetupDraft.getState().reset();
    await finishWith('158.0');
    expect(putCalls()).toHaveLength(2);
    expect(db.select().from(weightEntries).all()).toHaveLength(1);
  });

  it('no weigh-in is logged when the profile save fails', async () => {
    handlers['PUT /api/me/profile'] = () => json(500, { error: { status: 500 } });
    seedAboutYou();
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    await fireEvent.press(await finishButton());
    expect(await screen.findByText('Couldn’t save. Try again.')).toBeOnTheScreen();
    expect(db.select().from(weightEntries).all()).toHaveLength(0);
  });

  it('profile save failure keeps inputs and shows retry', async () => {
    handlers['PUT /api/me/profile'] = () => json(500, { error: { status: 500 } });

    seedAboutYou();
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    await fireEvent.press(await finishButton());

    expect(await screen.findByText('Couldn’t save. Try again.')).toBeOnTheScreen();
    expect(screen).toHavePathname('/setup/3');
    // Not kept for a later sync: setup waits for the server (no profile on the device yet)
    expect(Storage.getItemSync(PROFILE_PATCH_KEY)).toBeNull();
    // The inputs are kept (step 2 shows them again on Back)
    expect(useSetupDraft.getState()).toMatchObject({ startWeightText: '72', goalWeightText: '54' });

    // Retry once the server is back.
    handlers['PUT /api/me/profile'] = (body) => json(200, savedProfile(body));
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(putCalls()).toHaveLength(2);
    expect(putCalls()[1].body).toEqual(putCalls()[0].body);
  });

  it("a 400 maps the server's issues to field errors", async () => {
    handlers['PUT /api/me/profile'] = () =>
      json(400, {
        error: {
          status: 400,
          name: 'ValidationError',
          message: 'Invalid profile',
          details: { issues: [{ path: ['goalWeightKg'], message: 'Too small', code: 'too_small' }] },
        },
      });

    seedAboutYou();
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    await fireEvent.press(await finishButton());

    expect(await screen.findByText('Too small')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen).toHavePathname('/setup/2');
    // The refused patch is discarded; the inputs stay in the draft
    expect(Storage.getItemSync(PROFILE_PATCH_KEY)).toBeNull();
    expect(screen.getByLabelText('Goal weight in kilograms')).toHaveDisplayValue('54');
    // Editing the field clears its error.
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '55');
    expect(screen.queryByText('Too small')).toBeNull();
  });

  it('step 2 without a finished step 1 goes back to step 1', async () => {
    await startSetup('/setup/2');
    await waitFor(() => expect(screen).toHavePathname('/setup/1'));
  });

  it('the draft survives a remount (fold/unfold)', async () => {
    await startSetup();
    await fireEvent.changeText(await screen.findByLabelText('Height, feet'), '6');
    await fireEvent.changeText(screen.getByLabelText('Height, inches'), '3');
    await fireEvent.press(screen.getByRole('radio', { name: 'Female-typical' }));
    await act(async () => screen.unmount());

    await startSetup();
    expect(await screen.findByLabelText('Height, feet')).toHaveDisplayValue('6');
    expect(screen.getByLabelText('Height, inches')).toHaveDisplayValue('3');
    expect(screen.getByRole('radio', { name: 'Female-typical' })).toBeChecked();
  });
});

const HELP =
  "Pick what best fits your body right now. If you've been on hormone therapy for about a year or more, the option that matches your current hormones is usually closer. This only sets the starting estimate. From week 4, Nokaru adjusts it to your real results.";

describe('setup step 1: what is still to answer (UI/UX deep dive)', () => {
  const missing = () => screen.queryByTestId('setup-1-missing');

  it('names what is missing beside the disabled Continue, and goes when all are answered', async () => {
    await startSetup();
    expect(await screen.findByText('About you')).toBeOnTheScreen();
    expect(continueButton()).toBeDisabled();
    expect(missing()).toHaveTextContent('Still to answer: Height, Birth date, Body basis, Your usual day', { exact: false });
    // It sits with Continue, in the footer
    expect(within(screen.getByTestId('setup-footer')).getByTestId('setup-1-missing')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Height, feet'), '6');
    await fireEvent.changeText(screen.getByLabelText('Height, inches'), '3');
    await pickBirthDate('November', '23', '2003');
    await fireEvent.press(screen.getByRole('radio', { name: 'In between (average)' }));
    expect(missing()).toHaveTextContent('Still to answer: Your usual day', { exact: false });
    expect(missing()).toHaveProp('accessibilityLabel', 'Still to answer: Your usual day. Shows it');
    expect(within(missing()!).getByText('Show')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('radio', { name: /^Mostly sitting/ }));
    expect(missing()).toBeNull();
    expect(continueButton()).toBeEnabled();
  });

  it('scrolls to the first missing answer, below its block', () => {
    const ys = { height: 0, birthDate: 0, formulaBasis: 120, activityLevel: 520 };
    expect(missingScrollY(['height', 'birthDate', 'formulaBasis', 'activityLevel'], 300, ys)).toBe(284);
    expect(missingScrollY(['activityLevel'], 300, ys)).toBe(804);
    expect(missingScrollY(['formulaBasis', 'activityLevel'], 300, ys)).toBe(404);
    expect(missingScrollY(['height'], 0, ys)).toBe(0);
    expect(missingScrollY([], 300, ys)).toBeNull();
  });

  it('the line is a button that can be pressed', async () => {
    await startSetup();
    expect(await screen.findByText('About you')).toBeOnTheScreen();
    for (const [id, y] of [['setup-1-answers', 300], ['setup-1-tiles', 0], ['setup-1-basis', 120], ['setup-1-day', 520]] as const) {
      await fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 320, height: 100 } } });
    }
    expect(missing()).toHaveProp('accessibilityRole', 'button');
    await fireEvent.press(missing()!);
    expect(continueButton()).toBeDisabled();
  });

  it('keeps Delete account reachable, at the top and away from Continue', async () => {
    await startSetup();
    const link = await screen.findByRole('link', { name: 'Delete account' });
    expect(within(screen.getByTestId('setup-footer')).queryByRole('link', { name: 'Delete account' })).toBeNull();
    expect(within(screen.getByTestId('setup-scroll')).getByRole('link', { name: 'Delete account' })).toBe(link);
  });
});

describe('formula basis (owner decision)', () => {
  it('has no default; the label, options and helper text are as decided; the UI never says "sex"', async () => {
    await startSetup();
    expect(await screen.findByText('Body basis for the calorie formula')).toBeOnTheScreen();
    for (const name of ['Male-typical', 'Female-typical', 'In between (average)']) {
      expect(screen.getByRole('radio', { name })).not.toBeChecked();
    }
    expect(screen.getByText(HELP)).toBeOnTheScreen();
    expect(screen.getByText('Your usual day')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: /^On your feet some of the day/ })).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: /^Active/ })).toBeOnTheScreen();
    expect(screen.queryByText(/\bsex\b/i)).toBeNull();
    expect(screen.queryByLabelText(/\bsex\b/i)).toBeNull();

    // Everything else filled: still no Continue without a basis.
    await fireEvent.changeText(screen.getByLabelText('Height, feet'), '6');
    await fireEvent.changeText(screen.getByLabelText('Height, inches'), '3');
    await pickBirthDate('November', '23', '2003');
    await fireEvent.press(screen.getByRole('radio', { name: /^Mostly sitting/ }));
    expect(continueButton()).toBeDisabled();
    expect(useSetupDraft.getState().formulaBasis).toBeNull();
  });

  it('"Not sure?" selects In between (average)', async () => {
    await startSetup();
    await fireEvent.press(await screen.findByRole('button', { name: /^Not sure\?/ }));
    expect(screen.getByRole('radio', { name: 'In between (average)' })).toBeChecked();
    expect(useSetupDraft.getState().formulaBasis).toBe('average');
  });

  it('In between: the reveal sits between the male and female targets, and the payload sends formulaBasis only', async () => {
    handlers['PUT /api/me/profile'] = (body) => json(200, savedProfile(body));
    useSetupDraft.setState({
      units: 'metric',
      heightCmText: '191',
      heightCm: SAMPLE.heightCm,
      birthDate: SAMPLE.birthDate,
      formulaBasis: 'average',
      activityLevel: 'sedentary',
    });
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    // Male 1,660, female 1,470; the midpoint constant gives 1,560.
    expect(await screen.findByText('1,560')).toBeOnTheScreen();
    expect(screen.getByText('95')).toBeOnTheScreen();

    await fireEvent.press(await finishButton());
    await waitFor(() => expect(screen).toHavePathname('/'));
    const data = (putCalls()[0].body as { data: Record<string, unknown> }).data;
    expect(data.formulaBasis).toBe('average');
    expect('sex' in data).toBe(false);
  });

  it('a server that refuses In between gets a calm message, not the raw validation text', async () => {
    handlers['PUT /api/me/profile'] = () =>
      json(400, {
        error: {
          status: 400,
          name: 'ValidationError',
          message: 'Invalid profile',
          details: { issues: [{ path: ['sex'], message: 'Invalid option: expected one of "male"|"female"', code: 'invalid_value' }] },
        },
      });
    useSetupDraft.setState({
      units: 'metric',
      heightCmText: '191',
      heightCm: SAMPLE.heightCm,
      birthDate: SAMPLE.birthDate,
      formulaBasis: 'average',
      activityLevel: 'sedentary',
    });
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    await fireEvent.press(await finishButton());
    expect(
      await screen.findByText(
        'This server needs an update before In between can be saved. Pick another option for now, or try again later.',
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/Invalid option/)).toBeNull();
    expect(screen).toHavePathname('/setup/2');
  });

  it('the usual day is label-only: Active keeps the ×1.2 target', async () => {
    useSetupDraft.setState({
      units: 'metric',
      heightCmText: '191',
      heightCm: SAMPLE.heightCm,
      birthDate: SAMPLE.birthDate,
      formulaBasis: 'average',
      activityLevel: 'moderate',
    });
    await startSetup('/setup/2');
    await fireEvent.changeText(await screen.findByLabelText('Starting weight in kilograms'), '72');
    await fireEvent.changeText(screen.getByLabelText('Goal weight in kilograms'), '54');
    expect(await screen.findByText('1,560')).toBeOnTheScreen();
  });

  it("an older server's `sex` issue maps to the basis field", () => {
    expect(issuesToFieldErrors([{ path: ['sex'], message: 'Invalid option' }])).toEqual({ formulaBasis: 'Invalid option' });
  });
});

describe('deviceTimeZone', () => {
  it('uses the zone Intl reports, or UTC when it has none or an unknown one', () => {
    const spy = jest.spyOn(device, 'resolvedTimeZone');
    spy.mockReturnValue('America/Chicago');
    expect(deviceTimeZone()).toBe('America/Chicago');
    spy.mockReturnValue(undefined);
    expect(deviceTimeZone()).toBe('UTC');
    spy.mockReturnValue('Not/AZone');
    expect(deviceTimeZone()).toBe('UTC');
    spy.mockRestore();
  });
});
