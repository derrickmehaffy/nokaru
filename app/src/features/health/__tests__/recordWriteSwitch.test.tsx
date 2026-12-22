/**
 * "Save weigh-ins" and "Save water" to Health Connect (#957): off by default; turning one on asks
 * for its own write only, there and then; denied stays off; revoked later turns it off and says why;
 * turning it off asks nothing. Fake client.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { healthCopy } from '../copy';
import { setHcForTests } from '../hc';
import { RecordWriteSwitch } from '../RecordWriteSwitch';
import { waterWrite, weightWrite } from '../recordWrite/store';

let held: { weight: boolean; water: boolean };
let grant: boolean;
let asks: string[];

beforeEach(() => {
  Storage.removeItemSync(weightWrite.key);
  Storage.removeItemSync(waterWrite.key);
  weightWrite.resetForTests();
  waterWrite.resetForTests();
  held = { weight: false, water: false };
  grant = true;
  asks = [];
  setHcForTests({
    hcStatus: async () => 'available',
    hasWeightWritePermission: async () => held.weight,
    hasHydrationWritePermission: async () => held.water,
    requestWeightWritePermission: async () => {
      asks.push('weight');
      held.weight = grant;
      return grant;
    },
    requestHydrationWritePermission: async () => {
      asks.push('water');
      held.water = grant;
      return grant;
    },
    openHcSettings: async () => undefined,
  });
});
afterEach(() => setHcForTests(null));

const ui = (kind: 'weight' | 'water') => render(<ThemeProvider><RecordWriteSwitch kind={kind} /></ThemeProvider>);
const sw = (kind: 'weight' | 'water') => screen.getByTestId(`health-${kind}-write-switch`);

describe.each([
  ['weight', weightWrite, 'health.weightWrite'],
  ['water', waterWrite, 'health.waterWrite'],
] as const)('Save %s to Health Connect', (kind, store, copy) => {
  it('is off by default and asks nothing when shown', async () => {
    await ui(kind);
    expect(screen.getByText(healthCopy[`${copy}.title`])).toBeTruthy();
    expect(sw(kind).props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => {});
    expect(asks).toEqual([]);
  });

  it('turning it on asks for its own write only; granted, it is on; off asks nothing', async () => {
    await ui(kind);
    await fireEvent.press(sw(kind));
    await waitFor(() => expect(store.read().on).toBe(true));
    expect(asks).toEqual([kind]);
    await fireEvent.press(sw(kind));
    await waitFor(() => expect(store.read().on).toBe(false));
    expect(asks).toEqual([kind]);
  });

  it('denied: stays off and says how to allow it', async () => {
    grant = false;
    await ui(kind);
    await fireEvent.press(sw(kind));
    expect(await screen.findByTestId(`health-${kind}-write-denied`)).toHaveTextContent(healthCopy[`${copy}.denied`], { exact: false });
    expect(store.read().on).toBe(false);
  });

  it('revoked later: turns itself off and says why', async () => {
    store.setOn(true);
    await ui(kind);
    expect(await screen.findByTestId(`health-${kind}-write-revoked`)).toHaveTextContent(healthCopy[`${copy}.revoked`], { exact: false });
    expect(store.read().on).toBe(false);
  });
});
