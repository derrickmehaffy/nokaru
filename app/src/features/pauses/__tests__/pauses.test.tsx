/**
 * Planned breaks (pauses.md §1, #981): the rules the phone checks before a write (the server checks
 * them again), the outbox writes, and the screen through real taps on the cover layout. Synthetic
 * dates only.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { PROBLEM_COPY } from '../copy';
import { addPause, changePauseEnd, livePauses, pauseProblem, pauseState, removePause } from '../data';
import { PausesScreen } from '../PausesScreen';
import { pauses, type PauseRow } from '../schema';

const TODAY = '2026-03-10';
const row = (clientId: string, fromDate: string, toDate: string, over: Partial<PauseRow> = {}): PauseRow => ({ clientId, documentId: null, updatedAt: 'x', deletedAt: null, fromDate, toDate, ...over });

let db: Db;
beforeEach(() => {
  setClock(() => Date.parse(`${TODAY}T12:00:00Z`));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: 'UTC' } as never });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('the rules (§1)', () => {
  it('28 days at most; 14 days back and 365 ahead; the end on or after the start', () => {
    expect(pauseProblem({ fromDate: TODAY, toDate: '2026-04-06' }, [], TODAY)).toBeNull(); // 28 days
    expect(pauseProblem({ fromDate: TODAY, toDate: '2026-04-07' }, [], TODAY)).toBe('tooLong');
    expect(pauseProblem({ fromDate: '2026-02-24', toDate: TODAY }, [], TODAY)).toBeNull(); // 14 back
    expect(pauseProblem({ fromDate: '2026-02-23', toDate: TODAY }, [], TODAY)).toBe('tooFarBack');
    expect(pauseProblem({ fromDate: '2027-03-10', toDate: '2027-03-12' }, [], TODAY)).toBeNull();
    expect(pauseProblem({ fromDate: '2027-03-11', toDate: '2027-03-12' }, [], TODAY)).toBe('tooFarAhead');
    expect(pauseProblem({ fromDate: '2026-03-12', toDate: '2026-03-11' }, [], TODAY)).toBe('endsBefore');
  });

  it('no overlap with a live break (touching is fine; a removed one never counts), and 5 open at most', () => {
    const a = row('a', '2026-03-12', '2026-03-15');
    expect(pauseProblem({ fromDate: '2026-03-15', toDate: '2026-03-18' }, [a], TODAY)).toBe('overlap');
    expect(pauseProblem({ fromDate: '2026-03-16', toDate: '2026-03-18' }, [a], TODAY)).toBeNull();
    expect(pauseProblem({ fromDate: '2026-03-13', toDate: '2026-03-14' }, [{ ...a, deletedAt: 'x' }], TODAY)).toBeNull();
    const five = [1, 2, 3, 4, 5].map((i) => row(`p${i}`, `2026-04-0${i}`, `2026-04-0${i}`));
    expect(pauseProblem({ fromDate: '2026-05-01', toDate: '2026-05-02' }, five, TODAY)).toBe('tooMany');
    // An earlier break that's over doesn't count toward the 5
    expect(pauseProblem({ fromDate: '2026-05-01', toDate: '2026-05-02' }, [...five.slice(1), row('old', '2026-03-01', '2026-03-02')], TODAY)).toBeNull();
  });

  it('ending a long-running break early keeps its old start, and it never overlaps itself', () => {
    const long = row('l', '2026-02-20', '2026-03-15');
    expect(pauseProblem({ fromDate: long.fromDate, toDate: TODAY }, [long], TODAY, long)).toBeNull();
    expect(pauseState(long, TODAY)).toBe('now');
    expect(pauseState(row('x', '2026-03-11', '2026-03-12'), TODAY)).toBe('ahead');
    expect(pauseState(row('y', '2026-03-01', '2026-03-09'), TODAY)).toBe('over');
  });
});

describe('the words', () => {
  it('the limits read from the shared constants (pauses.md §1)', () => {
    expect(PROBLEM_COPY.tooLong).toBe('A break can be up to 4 weeks.');
    expect(PROBLEM_COPY.tooFarBack).toBe('A break can start up to 2 weeks back.');
    expect(PROBLEM_COPY.tooMany).toBe('You have 5 breaks planned. Remove one to add another.');
  });
});

describe('the writes', () => {
  it('add, end early and remove go through the outbox; a refused one writes nothing', async () => {
    const id = await addPause(db, { fromDate: '2026-03-12', toDate: '2026-03-18' }, TODAY);
    expect(livePauses(db).map((p) => [p.fromDate, p.toDate])).toEqual([['2026-03-12', '2026-03-18']]);
    expect(db.select().from(outbox).all().map((o) => [o.entity, o.op])).toEqual([['pauses', 'create']]);
    await expect(addPause(db, { fromDate: '2026-03-18', toDate: '2026-03-20' }, TODAY)).rejects.toThrow('overlap');
    expect(livePauses(db)).toHaveLength(1);
    await changePauseEnd(db, livePauses(db)[0]!, '2026-03-14', TODAY);
    expect(livePauses(db)[0]!.toDate).toBe('2026-03-14');
    await removePause(db, id);
    expect(livePauses(db)).toEqual([]);
    // The unsent create is cancelled outright: nothing goes to the server
    expect(db.select().from(outbox).all()).toEqual([]);
    expect(db.select().from(pauses).where(eq(pauses.clientId, id)).all().filter((p) => p.deletedAt == null)).toEqual([]);
  });
});

describe('the screen', () => {
  function Root() {
    return (
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    );
  }
  const open = async () => {
    await renderRouter({ _layout: Root, index: PausesScreen }, { initialUrl: '/' });
    await screen.findByTestId('pauses');
  };

  it('plans a week from today by default, lists it as running, ends it today, and removes it', async () => {
    await open();
    expect(screen.getByText('No breaks planned.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Plan a break' }));
    const sheet = within(await screen.findByTestId('plan-break-sheet-panel'));
    expect(sheet.getByTestId('pause-summary')).toHaveTextContent('Tue, Mar 10 – Mon, Mar 16 · 7 days');
    expect(sheet.getByRole('radio', { name: '1 week' })).toBeChecked();
    await fireEvent.press(sheet.getByRole('radio', { name: '2 weeks' }));
    expect(sheet.getByTestId('pause-summary')).toHaveTextContent('Tue, Mar 10 – Mon, Mar 23 · 14 days');
    await fireEvent.press(sheet.getByRole('button', { name: 'Starts: A day later' }));
    expect(sheet.getByTestId('pause-from')).toHaveTextContent('Wed, Mar 11');
    await fireEvent.press(sheet.getByRole('button', { name: 'Starts: A day earlier' }));
    await fireEvent.press(sheet.getByRole('button', { name: 'Plan this break' }));
    await waitFor(() => expect(screen.queryByTestId('plan-break-sheet-panel')).toBeNull());
    expect(await screen.findByText('On a break now')).toBeOnTheScreen();
    expect(screen.getByText('Tue, Mar 10 – Mon, Mar 23')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'End it today' }));
    await waitFor(() => expect(livePauses(db)[0]!.toDate).toBe(TODAY));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(livePauses(db)).toEqual([]));
    expect(await screen.findByText('No breaks planned.')).toBeOnTheScreen();
  });

  it('says what stops a break and keeps Plan off until it fits', async () => {
    await addPause(db, { fromDate: '2026-03-14', toDate: '2026-03-16' }, TODAY);
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Plan a break' }));
    const sheet = within(await screen.findByTestId('plan-break-sheet-panel'));
    expect(sheet.getByTestId('pause-summary')).toHaveTextContent(PROBLEM_COPY.overlap);
    expect(sheet.getByRole('button', { name: 'Plan this break' })).toBeDisabled();
    await fireEvent.press(sheet.getByRole('radio', { name: '3 days' }));
    // Mar 10 – Mar 12 ends before the other break
    expect(sheet.getByTestId('pause-summary')).toHaveTextContent('Tue, Mar 10 – Thu, Mar 12 · 3 days');
    expect(sheet.getByRole('button', { name: 'Plan this break' })).toBeEnabled();
  });
});
