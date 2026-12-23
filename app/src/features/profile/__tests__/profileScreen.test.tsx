import { Stack, useLocalSearchParams } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Text } from 'react-native';
import type { Profile } from '@nokaru/shared';

import ProfileRoute from '@/app/settings/profile';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { logWeight } from '@/features/progress/logic';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { clearProfilePatch, queueProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// Fictional sample figures only (the repo is public)
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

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
function ProgressStub() {
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  return <Text>{`Progress, focus ${focus ?? 'none'}`}</Text>;
}
const routes = { _layout: Root, 'settings/profile': ProfileRoute, progress: ProgressStub };
const open = async (profile: Partial<Profile> = {}) => {
  useProfile.setState({ profile: { ...PROFILE, ...profile } });
  await renderRouter(routes, { initialUrl: '/settings/profile' });
  await screen.findByTestId('profile-height');
};
const pending = () => useProfilePatch.getState().record?.patch ?? null;
const rowValue = (id: string) => screen.getByTestId(id);

beforeEach(() => {
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  // Offline: each change is kept on the phone (the offline profile patch), never sent here
  useNetwork.setState({ online: false });
  clearProfilePatch();
});
afterEach(() => {
  setDbChangeSource(null);
  clearProfilePatch();
});

describe('Settings › Profile', () => {
  it('shows the profile in its units', async () => {
    await open();
    expect(rowValue('profile-height')).toHaveTextContent('191 cm', { exact: false });
    expect(rowValue('profile-birth')).toHaveTextContent('Nov 2003', { exact: false });
    expect(rowValue('profile-goal')).toHaveTextContent('54.0 kg', { exact: false });
    expect(rowValue('profile-start')).toHaveTextContent('72.0 kg', { exact: false });
    expect(rowValue('profile-current')).toHaveTextContent('No weigh-ins yet', { exact: false });
    expect(screen.getByRole('radio', { name: 'In between (average)' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Mostly sitting/ })).toBeChecked();
    expect(screen.getByTestId('profile-targets-note')).toHaveTextContent('Your daily targets follow these.');
  });

  it('has no units toggle (Settings › Appearance & units now), and every row follows a units change', async () => {
    await open();
    expect(screen.queryByTestId('profile-units')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Imperial units' })).toBeNull();
    await act(async () => {
      queueProfilePatch({ units: 'imperial' });
    });
    await waitFor(() => expect(rowValue('profile-height')).toHaveTextContent('6 ft 3 in', { exact: false }));
    expect(rowValue('profile-goal')).toHaveTextContent('119.0 lb', { exact: false });
    expect(rowValue('profile-start')).toHaveTextContent('158.7 lb', { exact: false });
  });

  it('edits the height, and refuses one out of range', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('profile-height'));
    const field = await screen.findByTestId('profile-height-cm');
    await fireEvent.changeText(field, '99');
    expect(screen.getByText('Enter a height between 100 and 250 cm.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fireEvent.changeText(field, '160');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(pending()).toEqual({ heightCm: 160 }));
    await waitFor(() => expect(rowValue('profile-height')).toHaveTextContent('160 cm', { exact: false }));
  });

  it('edits the height in feet and inches', async () => {
    await open({ units: 'imperial' });
    await fireEvent.press(screen.getByTestId('profile-height'));
    expect(await screen.findByTestId('profile-height-ft')).toHaveDisplayValue('6');
    expect(screen.getByTestId('profile-height-in')).toHaveDisplayValue('3');
    await fireEvent.changeText(screen.getByTestId('profile-height-ft'), '5');
    await fireEvent.changeText(screen.getByTestId('profile-height-in'), '4');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(pending()).toEqual({ heightCm: 163 }));
  });

  it('edits the goal weight in the profile units', async () => {
    await open({ units: 'imperial' });
    await fireEvent.press(screen.getByTestId('profile-goal'));
    const field = await screen.findByTestId('profile-goal-input');
    expect(field).toHaveDisplayValue('119');
    await fireEvent.changeText(field, '10');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fireEvent.changeText(field, '125');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(pending()?.goalWeightKg).toBeCloseTo(56.699, 3));
    await waitFor(() => expect(rowValue('profile-goal')).toHaveTextContent('125.0 lb', { exact: false }));
  });

  it('changes the body basis alone when the target is computed', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: 'Male-typical' }));
    await waitFor(() => expect(pending()).toEqual({ formulaBasis: 'male' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Male-typical' })).toBeChecked());
  });

  it('raises a hand-set target under the new basis floor, and says so', async () => {
    await open({ formulaBasis: 'female', calorieTarget: 1300 });
    expect(screen.getByTestId('profile-targets-note')).toHaveTextContent(/set by hand/);
    await fireEvent.press(screen.getByRole('radio', { name: 'Male-typical' }));
    await waitFor(() => expect(pending()).toEqual({ formulaBasis: 'male', calorieTarget: 1500 }));
    expect(await screen.findByText(/^Saved on this phone\. It syncs when you’re online\. Your calorie target went up to 1,500 kcal/)).toBeOnTheScreen();
  });

  it('saves nothing for the choice already set', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: 'In between (average)' }));
    await fireEvent.press(screen.getByRole('radio', { name: /^Mostly sitting/ }));
    expect(pending()).toBeNull();
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('changes the usual day', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: /^On your feet some of the day/ }));
    await waitFor(() => expect(pending()).toEqual({ activityLevel: 'light' }));
  });

  it('shows the latest weigh-in as the current weight and opens the weigh-in on Progress', async () => {
    await logWeight(db, { weightKg: 70.4, tz: 'UTC', at: Date.parse('2026-12-01T08:00:00Z') });
    await logWeight(db, { weightKg: 69.8, tz: 'UTC', at: Date.parse('2026-12-08T08:00:00Z') });
    await open();
    await waitFor(() => expect(rowValue('profile-current')).toHaveTextContent('69.8 kg', { exact: false }));
    expect(rowValue('profile-current')).toHaveTextContent('Log a weigh-in on Progress', { exact: false });
    // The starting weight stays the setup baseline
    expect(rowValue('profile-start')).toHaveTextContent('72.0 kg', { exact: false });
    await fireEvent.press(rowValue('profile-current'));
    expect(await screen.findByText('Progress, focus weight')).toBeOnTheScreen();
    expect(pending()).toBeNull();
  });

  it('two weigh-ins on the newest day: the current weight is the shared pick, the earlier (#1036)', async () => {
    await logWeight(db, { weightKg: 70.4, tz: 'UTC', at: Date.parse('2026-12-08T07:00:00Z') });
    await logWeight(db, { weightKg: 69.8, tz: 'UTC', at: Date.parse('2026-12-08T20:00:00Z') });
    await open();
    await waitFor(() => expect(rowValue('profile-current')).toHaveTextContent('70.4 kg', { exact: false }));
  });

  it('no goal choice without app-config maintenanceGoal (#958)', async () => {
    await open();
    expect(screen.queryByTestId('profile-goal-choice')).toBeNull();
  });

  it('keep my weight steady: asks first, then sets the centre (the latest weigh-in here) and the goal weight (#958)', async () => {
    useAppConfig.setState({ maintenanceGoal: true });
    await logWeight(db, { weightKg: 69.8, tz: 'UTC', at: Date.parse('2026-12-08T08:00:00Z') });
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: /^Keep my weight steady/ }));
    expect(await screen.findByText('Keep your weight steady?')).toBeOnTheScreen();
    expect(pending()).toBeNull();
    await fireEvent.press(screen.getByText('Keep it steady'));
    await waitFor(() => expect(pending()).toMatchObject({ goal: 'maintain', goalWeightKg: 69.8, maintainWeightKg: 69.8 }));
    useAppConfig.setState({ maintenanceGoal: false });
  });

  it('in maintain the goal weight row gives way to "Steady around", and losing asks for a goal below the current weight (#958, QA 2 on #1066)', async () => {
    useAppConfig.setState({ maintenanceGoal: true });
    await logWeight(db, { weightKg: 61.2, tz: 'UTC', at: Date.parse('2026-12-08T08:00:00Z') });
    await open({ goal: 'maintain', maintainWeightKg: 61.2, goalWeightKg: 61.2 });
    expect(screen.queryByTestId('profile-goal')).toBeNull();
    expect(rowValue('profile-steady-centre')).toHaveTextContent('61.2 kg', { exact: false });
    await fireEvent.press(screen.getByRole('radio', { name: /^Lose weight/ }));
    // Worded for someone who started on steady too
    expect(await screen.findByText('Aim to lose weight?')).toBeOnTheScreen();
    expect(screen.queryByText(/Go back/)).toBeNull();
    // Steady's goal weight is the current weight: a loss needs a goal below it
    expect(screen.getByText('Enter a goal below your current weight (61.2 kg).')).toBeOnTheScreen();
    // The sheet's confirm button shares the option's words; the sheet is drawn last
    await fireEvent.press(screen.getAllByText('Lose weight').at(-1)!);
    expect(pending()).toBeNull();
    await fireEvent.changeText(screen.getByTestId('profile-goal-input'), '58');
    expect(screen.queryByText(/below your current weight/)).toBeNull();
    await fireEvent.press(screen.getAllByText('Lose weight').at(-1)!);
    await waitFor(() => expect(pending()).toMatchObject({ goal: 'lose', goalWeightKg: 58 }));
    useAppConfig.setState({ maintenanceGoal: false });
  });

  it('"Not now" on the switch to losing keeps steady (QA 2 on #1066)', async () => {
    useAppConfig.setState({ maintenanceGoal: true });
    await open({ goal: 'maintain', maintainWeightKg: 61.2, goalWeightKg: 61.2 });
    await fireEvent.press(screen.getByRole('radio', { name: /^Lose weight/ }));
    expect(await screen.findByText('Aim to lose weight?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Not now'));
    expect(screen.queryByText('Aim to lose weight?')).toBeNull();
    expect(pending()).toBeNull();
    useAppConfig.setState({ maintenanceGoal: false });
  });

  it('has no Save on the starting weight', async () => {
    await open();
    expect(rowValue('profile-start')).not.toHaveProp('accessibilityRole', 'button');
  });
});
