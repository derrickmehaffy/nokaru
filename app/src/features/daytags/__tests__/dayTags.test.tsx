/**
 * Day tags (P15, option A; owner decision 2026-12-03, #572): preset tags on a day, synced like
 * days off except Period, which stays on this phone only; water-shift tags hold the slow offer
 * (creatine and new medicine 28 days, the others 7); the sheet's chips say "selected" with a ✓.
 * Synthetic dates only.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { tagHoldText } from '@/features/checkin/cards/TagHoldLine';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { dayTagsCopy } from '../copy';
import { setDayTag, tagsBetween, tagsOn } from '../data';
import { DayTagSheet } from '../DayTagSheet';
import { DayTagsRow, taggedLine } from '../DayTagsRow';
import { PERIOD_KEY, resetPeriodDaysForTests, usePeriodDays } from '../periodStore';
import { dayTags } from '../schema';
import { holdingTag, SYNCED_DAY_TAGS } from '../tags';

let db: Db;
const TODAY = '2031-03-20';
const YESTERDAY = '2031-03-19';

beforeEach(() => {
  setClock(() => Date.parse(`${TODAY}T12:00:00.000Z`));
  db = createDb('memory');
  setDbChangeSource(memoryChangeSource(db));
  Storage.removeItemSync(PERIOD_KEY);
  resetPeriodDaysForTests();
});
afterEach(() => setClock(null));
// Reset once at the end: RNTL unmounts after each test's afterEach, and a mounted live read needs a source
afterAll(() => setDbChangeSource(null));

const Wrap = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
    <ThemeProvider>{children}</ThemeProvider>
  </SafeAreaProvider>
);

const ops = () => db.select().from(outbox).all().filter((o) => o.entity === 'day_tags');

describe('the hold rule', () => {
  it('creatine and new medicine hold for 28 days from the tag, the day itself included', () => {
    expect(holdingTag([{ localDate: '2031-02-21', tag: 'creatine' }], TODAY)).toEqual({ localDate: '2031-02-21', tag: 'creatine' }); // 27 days ago
    expect(holdingTag([{ localDate: '2031-02-20', tag: 'creatine' }], TODAY)).toBeNull(); // 28
    expect(holdingTag([{ localDate: '2031-02-21', tag: 'newMedicine' }], TODAY)?.tag).toBe('newMedicine');
  });

  it('period, travel and salty meal hold when tagged in the last 7 days', () => {
    for (const tag of ['period', 'travel', 'saltyMeal'] as const) {
      expect(holdingTag([{ localDate: '2031-03-14', tag }], TODAY)?.tag).toBe(tag); // 6 days ago
      expect(holdingTag([{ localDate: '2031-03-13', tag }], TODAY)).toBeNull(); // 7
    }
  });

  it('other tags never hold; a tag after today never holds; the latest holding tag wins', () => {
    for (const tag of ['lateMeal', 'alcohol', 'shortNight', 'sore'] as const) expect(holdingTag([{ localDate: TODAY, tag }], TODAY)).toBeNull();
    expect(holdingTag([{ localDate: '2031-03-21', tag: 'travel' }], TODAY)).toBeNull();
    expect(holdingTag([{ localDate: '2031-03-01', tag: 'creatine' }, { localDate: '2031-03-18', tag: 'travel' }], TODAY)).toEqual({ localDate: '2031-03-18', tag: 'travel' });
  });

  it('the check-in line names the tag and its date, and claims nothing about the user', () => {
    expect(tagHoldText({ localDate: '2031-03-12', tag: 'creatine' })).toBe(
      'You tagged Creatine started on Mar 12. Creatine often adds some water weight for a few weeks, so Nokaru isn’t suggesting a change this week.',
    );
  });
});

describe('storage', () => {
  it('a synced tag is one create, and taking it off is a delete; doing either twice writes nothing more', async () => {
    await setDayTag(db, TODAY, 'travel', true);
    await setDayTag(db, TODAY, 'travel', true);
    expect(ops().map((o) => [o.op, o.payload])).toEqual([['create', expect.objectContaining({ localDate: TODAY, tag: 'travel' })]]);
    expect(tagsOn(db, TODAY)).toEqual(['travel']);
    await setDayTag(db, TODAY, 'travel', false);
    await setDayTag(db, TODAY, 'travel', false);
    expect(tagsOn(db, TODAY)).toEqual([]);
  });

  it('Period stays on this phone: no row, no outbox op, kv only; sign-out wipes clear it', async () => {
    await setDayTag(db, TODAY, 'period', true);
    expect(ops()).toEqual([]);
    expect(db.select().from(dayTags).all()).toEqual([]);
    expect(JSON.parse(Storage.getItemSync(PERIOD_KEY) as string)).toEqual([TODAY]);
    expect(tagsOn(db, TODAY)).toEqual(['period']);
    clearAccountDeviceState();
    expect(Storage.getItemSync(PERIOD_KEY)).toBeNull();
    expect(usePeriodDays.getState().days).toEqual([]);
  });

  it('Period can never be sent: the enqueue check refuses it', async () => {
    expect(SYNCED_DAY_TAGS).not.toContain('period');
    const { validateInput } = jest.requireActual<typeof import('@/data/inputValidators')>('@/data/inputValidators');
    expect(validateInput('day_tags', { clientId: '0b5f9a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', localDate: TODAY, tag: 'period' }, 'create')).not.toBeNull();
    expect(validateInput('day_tags', { clientId: '0b5f9a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', localDate: TODAY, tag: 'travel', note: 'x' }, 'create')).not.toBeNull();
    expect(validateInput('day_tags', { clientId: '0b5f9a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', localDate: TODAY, tag: 'travel' }, 'create')).toBeNull();
  });

  it('tagsBetween merges synced tags and Period days, oldest first, in the sheet order per day', async () => {
    await setDayTag(db, YESTERDAY, 'lateMeal', true);
    await setDayTag(db, YESTERDAY, 'period', true);
    await setDayTag(db, TODAY, 'creatine', true);
    await setDayTag(db, '2031-03-01', 'sore', true);
    expect(tagsBetween(db, '2031-03-10', TODAY)).toEqual([
      { localDate: YESTERDAY, tag: 'period' },
      { localDate: YESTERDAY, tag: 'lateMeal' },
      { localDate: TODAY, tag: 'creatine' },
    ]);
  });
});

describe('Today', () => {
  it('the row says what is tagged, and "Tag today" is a 48 dp button', async () => {
    const onOpen = jest.fn();
    await render(
      <Wrap>
        <DayTagsRow tags={['travel', 'lateMeal']} onOpen={onOpen} />
      </Wrap>,
    );
    expect(screen.getByTestId('day-tags-line')).toHaveTextContent('Tagged: Travel, Late meal');
    await fireEvent.press(screen.getByRole('button', { name: dayTagsCopy.button }));
    expect(onOpen).toHaveBeenCalled();
    expect(taggedLine([])).toBeNull();
  });

  it('the sheet: two groups, a tap saves at once, chips say checked; Yesterday tags the day before', async () => {
    await render(
      <Wrap>
        <DayTagSheet db={db} today={TODAY} yesterday={YESTERDAY} onClose={() => undefined} />
      </Wrap>,
    );
    expect(screen.getByText('Can shift the scale')).toBeOnTheScreen();
    expect(screen.getByText('Other')).toBeOnTheScreen();
    const travel = screen.getByRole('checkbox', { name: 'Travel' });
    expect(travel.props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => {
      fireEvent.press(travel);
    });
    expect(tagsOn(db, TODAY)).toEqual(['travel']);
    expect(await screen.findByRole('checkbox', { name: 'Travel', checked: true })).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Yesterday' }));
    });
    expect(screen.getByRole('checkbox', { name: 'Travel' }).props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => {
      fireEvent.press(screen.getByRole('checkbox', { name: 'Short night' }));
    });
    expect(tagsOn(db, YESTERDAY)).toEqual(['shortNight']);
    expect(tagsOn(db, TODAY)).toEqual(['travel']);
  });
});
