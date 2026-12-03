/** A meal from a photo (camera contract): read, review, save. The API is mocked: no model call. */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';
import MealPhotoRoute from '@/app/photo';
import { setClock } from '@/data/clock';
import { useAppConfig } from '@/features/appConfig/appConfig';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { mealEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { adjustmentText, mealPhotoMessage } from '@/features/photo/mealPhoto';
import { itemsOf } from '@/features/photo/MealPhotoScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/meal.jpg', width: 4000, height: 3000 }] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/meal.jpg', width: 1000, height: 1000 }] })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/meal.jpg', width: 1568, height: 1176, base64: '/9j/2Q==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation(() => ({ exists: true, delete: jest.fn() })),
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);
let db: Db;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
function Home() {
  return null;
}
const routes = { _layout: Root, index: Home, photo: MealPhotoRoute };

// A generic example meal, as the fake estimator would answer (calibrated ×1.20)
const MEAL = {
  kind: 'meal',
  items: [
    { name: 'Grilled chicken', portion: '1 breast', calories: 300, proteinG: 45 },
    { name: 'Rice', portion: '1 cup', calories: 252, proteinG: 4.3 },
  ],
  calories: 552,
  proteinG: 49.3,
  confidence: 'medium',
  notes: null,
  adjustment: 1.2,
  rawCalories: 460,
  range: { low: 442, high: 690 },
};

let api: jest.SpyInstance;
beforeEach(() => {
  setClock(() => at('12:30'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  api = jest.spyOn(apiClient, 'apiFetch');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

async function openAndRead(answer: unknown = { data: MEAL }) {
  api.mockResolvedValueOnce(answer);
  await renderRouter(routes, { initialUrl: '/photo' });
  await screen.findByTestId('meal-photo');
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
}

it('reads the meal: total, its likely range, the +20 % note and protein to check', async () => {
  await openAndRead();
  expect(await screen.findByTestId('photo-total')).toHaveTextContent('552 kcal');
  expect(screen.getByTestId('photo-range')).toHaveTextContent('Likely 442–690 kcal');
  expect(screen.getByTestId('photo-adjustment')).toHaveTextContent('Photo estimates run low · adjusted +20 %');
  expect(screen.getByTestId('photo-protein')).toHaveTextContent('49.3 g protein · check this');
  expect(api.mock.calls[0][0]).toBe('/api/estimate/photo');
  // Lunch by the time of day
  expect(screen.getByRole('radio', { name: 'Lunch' })).toBeChecked();
});

it('edits, removes and adds items, then saves with the photo and the reviewed numbers', async () => {
  await openAndRead();
  await screen.findByTestId('photo-total');
  await fireEvent.changeText(screen.getByLabelText('Rice, calories'), '200');
  expect(screen.getByTestId('photo-total')).toHaveTextContent('500 kcal');
  await fireEvent.press(screen.getByRole('button', { name: 'Add item' }));
  await fireEvent.changeText(screen.getByLabelText('Item 3 name'), 'Salad');
  await fireEvent.changeText(screen.getByLabelText('Salad, calories'), '80');
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Salad' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Dinner' }));

  const append = jest.spyOn(FormData.prototype, 'append');
  api.mockImplementationOnce(async (_path: string, init: { body: FormData }) => {
    const data = JSON.parse(append.mock.calls.find(([k]) => k === 'data')![1] as unknown as string);
    void init;
    return {
      data: {
        ...data,
        documentId: 'doc1',
        updatedAt: '2026-11-28T20:31:00.000Z',
        deletedAt: null,
        estimateStatus: 'done',
        estimateError: null,
        hasPhoto: true,
      },
    };
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(api.mock.calls[1][0]).toBe('/api/meal-entries/photo');
  const fields = Object.fromEntries(append.mock.calls.map(([k, v]) => [k, v]));
  expect(fields.mode).toBe('meal');
  // The numbers were edited (rice 252 → 200): no adjustment hint, so none is stored
  expect(fields.adjustment).toBeUndefined();
  expect(fields.image).toEqual(expect.objectContaining({ name: 'meal.jpg', type: 'image/jpeg' }));
  const sent = JSON.parse(fields.data as unknown as string);
  expect(sent).toMatchObject({
    slot: 'dinner',
    source: 'photo',
    localDate: '2026-11-28',
    description: 'Grilled chicken, Rice',
    calories: 500,
    proteinG: 49.3,
    items: [
      { name: 'Grilled chicken', portion: '1 breast', calories: 300, proteinG: 45 },
      { name: 'Rice', portion: '1 cup', calories: 200, proteinG: 4.3 },
    ],
  });
  // Stored locally at once, as the server answered it
  await waitFor(() => expect(db.select().from(mealEntries).where(eq(mealEntries.clientId, sent.clientId)).get()).toMatchObject({ documentId: 'doc1', calories: 500, source: 'photo' }));
});

it("saved as the preview said: the preview's adjustment goes beside data, so the meal keeps it", async () => {
  await openAndRead();
  await screen.findByTestId('photo-total');
  // A renamed item keeps the numbers: the hint still holds
  await fireEvent.changeText(screen.getByLabelText('Item 2 name'), 'White rice');
  const append = jest.spyOn(FormData.prototype, 'append');
  api.mockResolvedValueOnce({ data: null });
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  const fields = Object.fromEntries(append.mock.calls.map(([k, v]) => [k, v]));
  expect(fields.adjustment).toBe('1.2');
  expect(JSON.parse(fields.data as unknown as string)).not.toHaveProperty('adjustment');
});

it('a server without calibration: no adjustment is sent', async () => {
  const { adjustment: _a, range: _r, rawCalories: _c, ...older } = MEAL;
  await openAndRead({ data: older });
  await screen.findByTestId('photo-total');
  expect(screen.queryByTestId('photo-adjustment')).toBeNull();
  expect(screen.queryByTestId('photo-range')).toBeNull();
  const append = jest.spyOn(FormData.prototype, 'append');
  api.mockResolvedValueOnce({ data: null });
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(append.mock.calls.map(([k]) => k)).toEqual(['mode', 'data', 'image']);
});

it('an edited number hides the range and the +20 % line; putting it back shows them again (QA 2 on #300)', async () => {
  await openAndRead();
  await screen.findByTestId('photo-adjustment');
  await fireEvent.changeText(screen.getByLabelText('Rice, calories'), '200');
  expect(screen.queryByTestId('photo-adjustment')).toBeNull();
  expect(screen.queryByTestId('photo-range')).toBeNull();
  expect(screen.getByTestId('photo-total').props.accessibilityLabel).toBe('500 kcal');
  await fireEvent.changeText(screen.getByLabelText('Rice, calories'), '252');
  expect(screen.getByTestId('photo-adjustment')).toBeOnTheScreen();
  // A removed row is an edit too
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Rice' }));
  expect(screen.queryByTestId('photo-adjustment')).toBeNull();
});

it('a note goes with the photo and becomes the description', async () => {
  api.mockResolvedValueOnce({ data: MEAL });
  await renderRouter(routes, { initialUrl: '/photo' });
  await screen.findByTestId('meal-photo');
  await fireEvent.changeText(screen.getByLabelText('Note for the photo, optional'), 'half of it');
  const append = jest.spyOn(FormData.prototype, 'append');
  await fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' }));
  await screen.findByTestId('photo-total');
  expect(append.mock.calls).toEqual(expect.arrayContaining([['mode', 'meal'], ['note', 'half of it']]));
});

it('no food in the photo, and the monthly AI cap, say so and offer typing instead', async () => {
  await openAndRead({ data: { kind: 'unknown', reason: 'a keyboard' } });
  expect(await screen.findByTestId('meal-photo-message')).toHaveTextContent(/^Couldn't see any food in that photo/);
  api.mockRejectedValueOnce(new ApiError('server', { status: 429, body: { error: { details: { code: 'user_budget' } } } }));
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  await waitFor(() => expect(screen.getByTestId('meal-photo-message')).toHaveTextContent("You've used this month's AI estimates · type the meal instead"));
});

it('a failed save keeps the review and says so', async () => {
  await openAndRead();
  await screen.findByTestId('photo-total');
  api.mockRejectedValueOnce(new ApiError('offline'));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByTestId('meal-photo-error')).toHaveTextContent("Couldn't reach the server · try Save again");
  expect(screen.getByTestId('photo-total')).toBeOnTheScreen();
  expect(db.select().from(mealEntries).all()).toEqual([]);
});

it('a save answered 409 (the same clientId, already saved) counts as saved', async () => {
  await openAndRead();
  await screen.findByTestId('photo-total');
  api.mockRejectedValueOnce(new ApiError('conflict', { status: 409 }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByTestId('meal-photo')).toBeNull());
});

it('offline: the buttons stay, and say the photo is estimated later (queueing: offlinePhoto.test.tsx)', async () => {
  useNetwork.setState({ online: false });
  await renderRouter(routes, { initialUrl: '/photo' });
  await screen.findByTestId('meal-photo');
  expect(screen.getByRole('button', { name: 'Take a photo' })).toBeEnabled();
  expect(screen.getByText(/estimated when you're back online/)).toBeOnTheScreen();
  await act(async () => undefined);
});

describe('"About how much?" on the review (portion-questions.md)', () => {
  const GUESSED = { ...MEAL, items: [MEAL.items[0], { ...MEAL.items[1], amountGuess: true }] };
  beforeEach(() => useAppConfig.setState({ amountQuestions: true }));
  afterEach(() => useAppConfig.setState({ amountQuestions: false }));

  it('asks inline on the guessed row; Small rescales it; the save carries no mark', async () => {
    await openAndRead({ data: GUESSED });
    await screen.findByTestId('photo-total');
    expect(screen.queryByTestId('photo-amount-question-0')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Rice, about how much: Small' }));
    expect(screen.queryByTestId('photo-amount-question-1')).toBeNull();
    expect(screen.getByText('1 cup (small)')).toBeOnTheScreen();
    expect(screen.getByTestId('photo-total')).toHaveTextContent('451 kcal');

    const append = jest.spyOn(FormData.prototype, 'append');
    api.mockResolvedValueOnce({ data: null });
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    const sent = JSON.parse(append.mock.calls.find(([k]) => k === 'data')![1] as unknown as string);
    expect(sent.items[1]).toEqual({ name: 'Rice', portion: '1 cup (small)', calories: 151, proteinG: 2.6 });
    // An answered size is the user's own estimate: no adjustment hint stored (PM on E1)
    expect(append.mock.calls.find(([k]) => k === 'adjustment')).toBeUndefined();
  });

  it('a row left unanswered saves as estimated (Medium), without the mark, and is not an edit: the hint and range stay', async () => {
    await openAndRead({ data: GUESSED });
    await screen.findByTestId('photo-total');
    expect(screen.getByTestId('photo-amount-question-1')).toBeOnTheScreen();
    expect(screen.getByTestId('photo-range')).toHaveTextContent('Likely 442–690 kcal');
    expect(screen.getByTestId('photo-adjustment')).toBeOnTheScreen();
    const append = jest.spyOn(FormData.prototype, 'append');
    api.mockResolvedValueOnce({ data: null });
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    const sent = JSON.parse(append.mock.calls.find(([k]) => k === 'data')![1] as unknown as string);
    expect(sent.items[1]).toEqual({ name: 'Rice', portion: '1 cup', calories: 252, proteinG: 4.3 });
    // As the preview said: its adjustment is stored with the meal
    expect(append.mock.calls.find(([k]) => k === 'adjustment')?.[1]).toBe('1.2');
  });

  it('typing a number on the row settles it; no flag, no question', async () => {
    await openAndRead({ data: GUESSED });
    await screen.findByTestId('photo-total');
    await fireEvent.changeText(screen.getByLabelText('Rice, calories'), '240');
    expect(screen.queryByTestId('photo-amount-question-1')).toBeNull();
    useAppConfig.setState({ amountQuestions: false });
  });

  it('never asks without amountQuestions', async () => {
    useAppConfig.setState({ amountQuestions: false });
    await openAndRead({ data: GUESSED });
    await screen.findByTestId('photo-total');
    expect(screen.queryByTestId('photo-amount-question-1')).toBeNull();
  });
});

describe('logic', () => {
  it('reviewed rows: names needed, numbers clamped, at least one item', () => {
    expect(itemsOf([{ name: ' ', portion: '', kcal: '1', protein: '' }])).toEqual({ ok: false, message: 'Name item 1, or remove it.' });
    expect(itemsOf([{ name: 'Soup', portion: '', kcal: '', protein: '' }])).toEqual({ ok: false, message: 'Add the calories for Soup.' });
    expect(itemsOf([])).toMatchObject({ ok: false });
    expect(itemsOf([{ name: 'Soup', portion: '', kcal: '9000', protein: '2.25' }])).toEqual({
      ok: true,
      items: [{ name: 'Soup', portion: '1 serving', calories: 5000, proteinG: 2.3 }],
    });
  });
  it('copy', () => {
    expect(adjustmentText(1.2)).toBe('Photo estimates run low · adjusted +20 %');
    expect(mealPhotoMessage(new ApiError('server', { status: 429, body: { error: { details: { code: 'daily_limit' } } } }))).toMatch(/used up/);
  });
});
