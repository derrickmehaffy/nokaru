/**
 * Day off on Today (phase 3, PR 1): the header ⋯ menu, the "Day off · not counted" line with
 * Undo, the undo toast, and the a11y labels.
 */
import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { dayOffs, outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { markDayOff } from '../data';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const TODAY = '2026-11-28';
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1994-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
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

async function renderToday() {
  await renderRouter({ _layout: Root, index: TodayScreen }, { initialUrl: '/' });
  await screen.findByTestId('today');
}

const live = () => db.select().from(dayOffs).all().filter((r) => r.deletedAt == null);
const ops = () => db.select().from(outbox).all();

async function openMenu() {
  await fireEvent.press(screen.getByLabelText('Day menu'));
  await screen.findByTestId('day-menu');
}

beforeEach(() => {
  // 22:30 in Los Angeles on Nov 28 is 06:30 UTC on Nov 29: the day off is the local date.
  setClock(() => Date.parse(`${TODAY}T22:30:00-08:00`));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.useRealTimers();
});

describe('Day off on Today', () => {
  it('the ⋯ button is labelled "Day menu" and opens a menu with the hint', async () => {
    await renderToday();
    const button = screen.getByRole('button', { name: 'Day menu' });
    expect(button).toBeOnTheScreen();
    await openMenu();
    expect(screen.getByRole('menuitem', { name: 'Mark as day off' })).toBeOnTheScreen();
    // Shown under the item, and read with it (its hint), not as a separate stop
    expect(screen.getByText('A day off drops out of your averages. You can undo it.', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole('menuitem', { name: 'Mark as day off' })).toHaveProp(
      'accessibilityHint',
      'A day off drops out of your averages. You can undo it.',
    );
    expect(screen.queryByText('A day off drops out of your averages. You can undo it.')).toBeNull();
    expect(screen.queryByTestId('day-off-line')).toBeNull();
  });

  it('"Mark as day off" marks the profile-timezone date, shows the line, and offers Undo', async () => {
    await renderToday();
    await openMenu();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Mark as day off' }));

    expect(await screen.findByText('Day off · not counted')).toBeOnTheScreen();
    expect(live()).toEqual([expect.objectContaining({ localDate: TODAY, note: null })]);
    expect(ops().map((o) => o.op)).toEqual(['create']);
    expect(screen.getByText('Marked as a day off')).toBeOnTheScreen();
    expect(screen.queryByTestId('day-menu')).toBeNull();

    // The toast's Undo takes it back, with nothing left to send.
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByTestId('day-off-line')).toBeNull());
    expect(live()).toEqual([]);
    expect(ops()).toEqual([]);
  });

  it('the line\'s Undo unmarks the day; the toast\'s Undo marks it again', async () => {
    await markDayOff(db, TODAY);
    await renderToday();
    expect(screen.getByText('Day off · not counted')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Undo the day off' }));
    await waitFor(() => expect(screen.queryByTestId('day-off-line')).toBeNull());
    expect(live()).toEqual([]);
    expect(screen.getByText('Day off removed')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByTestId('day-off-line')).toBeOnTheScreen();
    expect(live()).toHaveLength(1);
  });

  it('on a day off the menu says "Not a day off" and unmarks', async () => {
    await markDayOff(db, TODAY);
    await renderToday();
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Mark as day off' })).toBeNull();
    // The hint describes what unmarking does, not what marking does (QA 2, #101).
    expect(screen.getByText('Counts in your averages again.', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole('menuitem', { name: 'Not a day off' })).toHaveProp('accessibilityHint', 'Counts in your averages again.');
    expect(screen.queryByText('A day off drops out of your averages. You can undo it.', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Not a day off' }));
    await waitFor(() => expect(screen.queryByTestId('day-off-line')).toBeNull());
    expect(live()).toEqual([]);
  });

  it('a day off on another date does not show on Today', async () => {
    await markDayOff(db, '2026-11-27');
    await renderToday();
    expect(screen.queryByTestId('day-off-line')).toBeNull();
  });

  it('shows a day off that arrives while Today is open (a sync, another screen)', async () => {
    await renderToday();
    expect(screen.queryByTestId('day-off-line')).toBeNull();
    await act(async () => {
      await markDayOff(db, TODAY);
    });
    expect(await screen.findByTestId('day-off-line')).toBeOnTheScreen();
  });

  it('the backdrop closes the menu without writing anything', async () => {
    await renderToday();
    await openMenu();
    await fireEvent.press(screen.getByTestId('day-menu-backdrop'));
    await waitFor(() => expect(screen.queryByTestId('day-menu')).toBeNull());
    expect(ops()).toEqual([]);
  });

  it('the line is neutral: muted text, no red anywhere in it', async () => {
    await markDayOff(db, TODAY);
    await renderToday();
    const colours: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) return node.forEach(walk);
      const n = node as { props?: { style?: unknown; color?: unknown }; children?: unknown };
      const style = StyleSheet.flatten(n.props?.style as never) as Record<string, unknown> | undefined;
      for (const [k, v] of Object.entries(style ?? {})) if (/color/i.test(k) && typeof v === 'string') colours.push(v);
      if (typeof n.props?.color === 'string') colours.push(n.props.color);
      walk(n.children);
    };
    walk(screen.getByTestId('day-off-line'));
    expect(colours.length).toBeGreaterThan(0);
    for (const c of colours) {
      const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
      if (m) {
        const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
        expect(r > 170 && g < 110 && b < 110).toBe(false);
      }
    }
  });
});
