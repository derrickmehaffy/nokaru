/**
 * Coming back after a gap (coming-back.md, Research #530): A1, Today's welcome-back card after 7 or
 * more days with nothing logged (no counts, once per gap, a log ends it); C1, the check-in's rebuild
 * wording when a gap ended in the last 3 weeks. "Logged" is what the user records, by localDate;
 * steps, sleep and Health Connect activities don't count.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { Text } from 'react-native';
import type { LossRateResult } from '@nokaru/shared';

import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { createDb, type Db } from '@/data/db';
import { memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { dayOffs, mealEntries, weightEntries } from '@/data/schema';
import { activitySessions } from '@/features/activity/schema';
import { HeroCard, rateLine } from '@/features/checkin/cards/HeroStats';
import { pauses } from '@/features/pauses/schema';
import { waterEntries } from '@/features/water/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import {
  breakInGap,
  emptyDaysBetween,
  lastLoggedDay,
  loggedDaysForRebuild,
  rebuildingAfterGap,
  welcomeBackDue,
  WELCOME_BACK_SEEN_KEY,
} from '../comingBack';
import { useWelcomeBack, WelcomeBackCard, welcomeBackCopy } from '../WelcomeBackCard';

let db: Db;
let n = 0;
const T = '2026-12-01T00:00:00.000Z';
const weigh = (localDate: string, extra: Record<string, unknown> = {}) =>
  db.insert(weightEntries).values({ clientId: `w${n++}`, updatedAt: T, measuredAt: `${localDate}T08:00:00.000Z`, localDate, weightKg: 70, source: 'manual', ...extra } as never).run();
const water = (localDate: string) =>
  db.insert(waterEntries).values({ clientId: `h${n++}`, updatedAt: T, loggedAt: `${localDate}T09:00:00.000Z`, localDate, amountMl: 250, source: 'manual' } as never).run();
const dayOff = (localDate: string) => db.insert(dayOffs).values({ clientId: `o${n++}`, updatedAt: T, localDate } as never).run();
const activity = (localDate: string, source: 'nokaru' | 'health_connect') =>
  db
    .insert(activitySessions)
    .values({ clientId: `a${n++}`, updatedAt: T, localDate, type: 'walk', startedAt: `${localDate}T07:00:00.000Z`, endedAt: `${localDate}T07:30:00.000Z`, movingSeconds: 1800, pauses: [], source } as never)
    .run();

beforeEach(() => {
  db = createDb('memory');
  setDbChangeSource(memoryChangeSource(db));
  Storage.removeItemSync(WELCOME_BACK_SEEN_KEY);
});
// Reset once at the end: RNTL unmounts after each test's afterEach, and a mounted live read needs a source
afterAll(() => setDbChangeSource(null));

describe('the rules', () => {
  it('counts whole empty days between two logged days', () => {
    expect(emptyDaysBetween('2026-12-01', '2026-12-01')).toBe(0);
    expect(emptyDaysBetween('2026-12-01', '2026-12-02')).toBe(0);
    expect(emptyDaysBetween('2026-12-01', '2026-12-09')).toBe(7);
  });

  it('A1: due after 7 or more empty days before today, never for a new user, once per gap', () => {
    const today = '2026-12-18';
    expect(welcomeBackDue({ today, lastLogged: null, seen: null })).toBe(false);
    expect(welcomeBackDue({ today, lastLogged: '2026-12-11', seen: null })).toBe(false); // 6 empty days
    expect(welcomeBackDue({ today, lastLogged: '2026-12-10', seen: null })).toBe(true); // 7
    expect(welcomeBackDue({ today, lastLogged: '2026-12-10', seen: '2026-12-10' })).toBe(false);
    // A later gap has another last day: it shows again
    expect(welcomeBackDue({ today, lastLogged: '2026-12-10', seen: '2026-11-01' })).toBe(true);
    expect(welcomeBackDue({ today, lastLogged: today, seen: null })).toBe(false);
  });

  it('C1: rebuilding while a 7-day gap ended within the last 21 days', () => {
    const today = '2026-12-21';
    expect(rebuildingAfterGap(today, ['2026-12-01', '2026-12-09', '2026-12-10'])).toBe(true);
    expect(rebuildingAfterGap(today, ['2026-12-01', '2026-12-08'])).toBe(false); // 6 empty days
    // The gap ended 22 days ago: rebuilt
    expect(rebuildingAfterGap(today, ['2026-11-20', '2026-11-29', '2026-11-30'])).toBe(false);
    expect(rebuildingAfterGap(today, [])).toBe(false);
  });
});

describe('the local reads', () => {
  it('the last logged day takes the latest across tables, leaving out tombstones, the future and Health Connect activities', () => {
    weigh('2026-12-03');
    water('2026-12-05');
    weigh('2026-12-09', { deletedAt: T });
    activity('2026-12-10', 'health_connect');
    weigh('2026-12-30');
    expect(lastLoggedDay(db, '2026-12-18')).toBe('2026-12-05');
    activity('2026-12-06', 'nokaru');
    dayOff('2026-12-07');
    expect(lastLoggedDay(db, '2026-12-18')).toBe('2026-12-07');
  });

  it('a gap that started before the window still counts', () => {
    weigh('2026-11-01');
    water('2026-12-15');
    const days = loggedDaysForRebuild(db, '2026-12-21');
    expect(days).toEqual(['2026-11-01', '2026-12-15']);
    expect(rebuildingAfterGap('2026-12-21', days)).toBe(true);
  });

  it('a meal counts like any log', () => {
    db.insert(mealEntries)
      .values({ clientId: 'm1', updatedAt: T, eatenAt: '2026-12-12T12:00:00.000Z', localDate: '2026-12-12', slot: 'lunch', description: 'Soup', source: 'manual' } as never)
      .run();
    expect(lastLoggedDay(db, '2026-12-18')).toBe('2026-12-12');
  });
});

function Harness({ today, onWeigh = jest.fn(), onGym = jest.fn() }: { today: string; onWeigh?: () => void; onGym?: () => void }) {
  const wb = useWelcomeBack(db, today);
  return (
    <ThemeProvider>
      {wb ? <WelcomeBackCard onWeigh={onWeigh} onGym={onGym} onDismiss={wb.dismiss} afterBreak={wb.afterBreak} /> : <Text>none</Text>}
    </ThemeProvider>
  );
}

describe('after a planned break (pauses.md §3c)', () => {
  const brk = (fromDate: string, toDate: string) => db.insert(pauses).values({ clientId: `p-${fromDate}`, updatedAt: T, fromDate, toDate }).run();

  it('breakInGap: during a break, after one in the gap, or none', () => {
    const b = [{ fromDate: '2026-12-05', toDate: '2026-12-14' }];
    expect(breakInGap(b, '2026-12-01', '2026-12-10')).toBe('during');
    expect(breakInGap(b, '2026-12-01', '2026-12-18')).toBe('after');
    expect(breakInGap(b, '2026-12-15', '2026-12-24')).toBeNull();
    expect(breakInGap([{ ...b[0]!, deletedAt: T }], '2026-12-01', '2026-12-18')).toBeNull();
  });

  it('no card while the break runs; after it, the calm "from your break" one', async () => {
    weigh('2026-12-01');
    brk('2026-12-04', '2026-12-20');
    await render(<Harness today="2026-12-18" />);
    expect(screen.getByText('none')).toBeOnTheScreen();
  });

  it('back after a break: "Welcome back from your break."', async () => {
    weigh('2026-12-01');
    brk('2026-12-04', '2026-12-14');
    await render(<Harness today="2026-12-18" />);
    expect(screen.getByTestId('welcome-back')).toHaveTextContent(/^Welcome back from your break\./);
  });
});

describe('the card on Today', () => {
  it('says welcome back with no count and no "missed"; its buttons go to a weigh-in and the gym', async () => {
    weigh('2026-12-01');
    const onWeigh = jest.fn();
    const onGym = jest.fn();
    await render(<Harness today="2026-12-18" onWeigh={onWeigh} onGym={onGym} />);
    const card = screen.getByTestId('welcome-back');
    // Icons are ligature text (close, monitor_weight, fitness_center): left out of what's read
    expect(card).toHaveTextContent(/^Welcome back\.Pick up wherever suits you\.close(monitor_weight)Log today’s weight(fitness_center)See what’s next at the gym$/);
    expect(card).not.toHaveTextContent(/\d|missed|streak|days? away/i);
    await fireEvent.press(screen.getByTestId('welcome-back-weigh'));
    await fireEvent.press(screen.getByTestId('welcome-back-gym'));
    expect(onWeigh).toHaveBeenCalledTimes(1);
    expect(onGym).toHaveBeenCalledTimes(1);
  });

  it('a log ends the gap and the card goes', async () => {
    weigh('2026-12-01');
    await render(<Harness today="2026-12-18" />);
    expect(screen.getByTestId('welcome-back')).toBeOnTheScreen();
    water('2026-12-18');
    expect(await screen.findByText('none')).toBeOnTheScreen();
  });

  it('the ✕ hides it for this gap, also after a restart; a later gap shows it again', async () => {
    weigh('2026-12-01');
    const first = await render(<Harness today="2026-12-18" />);
    await fireEvent.press(screen.getByRole('button', { name: welcomeBackCopy.dismiss }));
    expect(screen.getByText('none')).toBeOnTheScreen();
    await first.unmount();
    const second = await render(<Harness today="2026-12-18" />);
    expect(screen.getByText('none')).toBeOnTheScreen();
    await second.unmount();
    weigh('2026-12-18');
    await render(<Harness today="2027-01-05" />);
    expect(screen.getByTestId('welcome-back')).toBeOnTheScreen();
  });

  it("another account's sign-in forgets the hidden gap", () => {
    Storage.setItemSync(WELCOME_BACK_SEEN_KEY, '2026-12-01');
    clearAccountDeviceState();
    expect(Storage.getItemSync(WELCOME_BACK_SEEN_KEY)).toBeNull();
  });
});

describe('the check-in while data rebuilds (C1)', () => {
  const notEnough = { status: 'notEnoughData' } as LossRateResult;
  it('the rate line explains the rebuild, with the breaks line; otherwise unchanged', async () => {
    expect(rateLine(notEnough, 'metric')).toMatch(/^Weigh in 4 or more days/);
    expect(rateLine(notEnough, 'metric', true)).toBe('Your weekly picture rebuilds over the next 2–3 weeks as you weigh in and log. Nothing changes until then.');
    const stats = { trendChangeKg: null, sinceStartKg: null } as never;
    const withGap = await render(
      <ThemeProvider>
        <HeroCard stats={stats} rate={notEnough} units="metric" onTrack={false} rebuilding />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('checkin-rate-breaks')).toHaveTextContent('Weight often goes up a little during breaks; that’s normal and usually settles.');
    await withGap.unmount();
    await render(
      <ThemeProvider>
        <HeroCard stats={stats} rate={notEnough} units="metric" onTrack={false} />
      </ThemeProvider>,
    );
    expect(screen.queryByTestId('checkin-rate-breaks')).toBeNull();
  });
});
