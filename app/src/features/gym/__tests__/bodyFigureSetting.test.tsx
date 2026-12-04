/**
 * Settings › Gym › Body figure (P5; suggested-libraries.md "Decided", Security #574): male or
 * female, a display preference kept in this device's kv storage. Changing it changes the figure's
 * body; it's never an outbox op, never synced, never on the connector, never the formula basis, and
 * an account clear forgets it (Security and the PM on #592).
 */
import fs from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';

import { createMemoryDb } from '@/data/db.memory';
import { listOps } from '@/data/outbox';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { clearGymAccountState } from '../accountState';
import { BodyFigureRow } from '../BodyFigureRow';
import { BODY_FIGURE_KEY, DEFAULT_BODY_FIGURE, resetBodyFigureCache, setBodyFigure, useBodyFigure } from '../bodyFigureSetting';
import { SessionMusclesCard } from '../SessionMuscles';
import type { WorkoutSet } from '../schema';

const SETS: WorkoutSet[] = [{ exerciseId: 'seated-row', setIndex: 1, warmup: false, weight: 30, unit: 'kg', reps: 10, done: true }];

type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
/** The library labels its Svg "male-body-front" and so on: which bodies are drawn. */
function bodiesDrawn(): string[] {
  const out: string[] = [];
  const walk = (n: Json | string | null) => {
    if (!n || typeof n === 'string') return;
    const l = n.props.accessibilityLabel;
    if (typeof l === 'string' && /-body-(front|back)$/.test(l)) out.push(l);
    for (const c of n.children ?? []) walk(c);
  };
  const tree = screen.toJSON() as Json | Json[] | null;
  for (const n of Array.isArray(tree) ? tree : [tree]) walk(n);
  return out;
}

const checked = (id: string) => screen.getByTestId(id).props.accessibilityState?.checked;

beforeEach(() => {
  Storage.removeItemSync(BODY_FIGURE_KEY);
  resetBodyFigureCache();
});
afterAll(() => {
  Storage.removeItemSync(BODY_FIGURE_KEY);
  resetBodyFigureCache();
});

it('defaults to the male body, as a radio pair under Settings › Gym', async () => {
  expect(DEFAULT_BODY_FIGURE).toBe('male');
  await render(
    <ThemeProvider>
      <BodyFigureRow />
    </ThemeProvider>,
  );
  const group = screen.getByLabelText('Body figure, The outline in your session review');
  expect(group.props.accessibilityRole).toBe('radiogroup');
  expect(screen.getByTestId('body-figure-male').props.accessibilityRole).toBe('radio');
  expect(screen.getByTestId('body-figure-male').props.accessibilityLabel).toBe('Male');
  expect(screen.getByTestId('body-figure-female').props.accessibilityLabel).toBe('Female');
  expect([checked('body-figure-male'), checked('body-figure-female')]).toEqual([true, false]);
  // Nothing is written until the user picks
  expect(Storage.getItemSync(BODY_FIGURE_KEY)).toBeNull();
});

it('a pick changes the figure’s body at once, persists in kv, and is read back after a relaunch', async () => {
  const db = createMemoryDb();
  await render(
    <ThemeProvider>
      <BodyFigureRow />
      <SessionMusclesCard sets={SETS} />
    </ThemeProvider>,
  );
  expect(bodiesDrawn()).toEqual(['male-body-front', 'male-body-back']);

  await fireEvent.press(screen.getByTestId('body-figure-female'));
  expect(bodiesDrawn()).toEqual(['female-body-front', 'female-body-back']);
  expect([checked('body-figure-male'), checked('body-figure-female')]).toEqual([false, true]);
  expect(Storage.getItemSync(BODY_FIGURE_KEY)).toBe('female');
  // Not an outbox op: nothing queued to send
  expect(listOps(db)).toEqual([]);

  // A relaunch reads it back
  await act(async () => resetBodyFigureCache());
  expect(bodiesDrawn()).toEqual(['female-body-front', 'female-body-back']);

  await fireEvent.press(screen.getByTestId('body-figure-male'));
  expect(Storage.getItemSync(BODY_FIGURE_KEY)).toBe('male');
  expect(bodiesDrawn()).toEqual(['male-body-front', 'male-body-back']);
});

it('an unknown stored value falls back to the default', async () => {
  Storage.setItemSync(BODY_FIGURE_KEY, 'robot');
  resetBodyFigureCache();
  await render(
    <ThemeProvider>
      <BodyFigureRow />
    </ThemeProvider>,
  );
  expect([checked('body-figure-male'), checked('body-figure-female')]).toEqual([true, false]);
});

it('an account clear (sign-out, a wipe) forgets it: storage and the figure go back to the default', async () => {
  setBodyFigure('female');
  clearGymAccountState();
  expect(Storage.getItemSync(BODY_FIGURE_KEY)).toBeNull();
  expect((await renderHook(() => useBodyFigure())).result.current).toBe(DEFAULT_BODY_FIGURE);
  // And after a relaunch (re-read from storage)
  resetBodyFigureCache();
  expect((await renderHook(() => useBodyFigure())).result.current).toBe(DEFAULT_BODY_FIGURE);
});

it('is never sent: the outbox, sync, profile, auth and connector code never name it', () => {
  const ROOT = path.resolve(__dirname, '../../../../..');
  const files: string[] = [];
  const walk = (p: string) => {
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) {
      for (const e of fs.readdirSync(p)) if (e !== 'node_modules' && e !== '__tests__') walk(path.join(p, e));
    } else if (/\.(t|j)sx?$/.test(p)) files.push(p);
  };
  // The app's send paths (outbox, sync, the profile patch, auth) and the server's connector (MCP)
  for (const p of ['app/src/data', 'app/src/auth', 'app/src/state', 'app/src/setup', 'server/src/mcp-tools', 'server/src/plugins/end-users-mcp']) walk(path.join(ROOT, p));
  expect(files.length).toBeGreaterThan(20);
  const named = files.filter((f) => /bodyFigure|gym\.bodyFigure|BODY_FIGURE/.test(fs.readFileSync(f, 'utf8')));
  expect(named.map((f) => path.relative(ROOT, f))).toEqual([]);
  // Only the store module writes the key, and only to kv storage
  // The code, not its doc comment (which says what it never does)
  const store = fs
    .readFileSync(path.join(__dirname, '..', 'bodyFigureSetting.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  expect(store).not.toMatch(/enqueue|outbox|profilePatch|fetch\(|formulaBasis|basisOfProfile/);
  expect(store.match(/Storage\.setItemSync\(/g)).toHaveLength(1);
});
