/**
 * The recovery hint App 1 shows (P11, design §6–§7): off until on; nothing without the permission;
 * the profile's medication mode skips the resting-HR rules; words only, never a score, colour,
 * diagnosis or "readiness"; the "Why?" sheet names the app; nothing of it reaches the check-in.
 */
import { act, render, renderHook, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { RecoveryInfoSheet, recoveryCopy, useRecoveryHint } from '../hint';
import { minusDays, type HrNight } from '../rules';
import { RECOVERY_KEY, resetRecoveryStateForTests, setRecoveryState } from '../store';

const TODAY = '2026-12-02';
const ZEPP = 'com.huami.watch.hmwatchmanager';
const raised: HrNight[] = [...Array.from({ length: 30 }, (_, i) => 54 + (i % 3)), 55, 60, 60].map((v, i, all) => ({
  localDate: minusDays(TODAY, all.length - 1 - i),
  restingBpm: v,
  restingOrigin: ZEPP,
  hrvLn: null,
  hrvOrigin: null,
}));

beforeEach(() => {
  Storage.removeItemSync(RECOVERY_KEY);
  resetRecoveryStateForTests();
  useProfile.setState({ profile: null });
});

it('off: nothing; on without the permission: nothing; on and granted: the hint', async () => {
  const { result } = await renderHook(() => useRecoveryHint(TODAY));
  expect(result.current).toEqual({ show: false, why: 'off' });
  await act(async () => setRecoveryState({ on: true, granted: false, nights: raised }));
  expect(result.current).toEqual({ show: false, why: 'noPermission' });
  await act(async () => setRecoveryState({ granted: true }));
  expect(result.current).toEqual({ show: true, signal: 'restingHr', nights: 'sustained', origin: ZEPP });
});

it('the profile’s medication mode skips the resting-HR rules', async () => {
  setRecoveryState({ on: true, granted: true, nights: raised });
  useProfile.setState({ profile: { medicationMode: true } as Profile });
  const { result } = await renderHook(() => useRecoveryHint(TODAY));
  expect(result.current).toEqual({ show: false, why: 'noData' });
});

it('the sheet names the app and says it is a hint, not medical advice', async () => {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <RecoveryInfoSheet hint={{ show: true, signal: 'restingHr', nights: 'sustained', origin: 'com.ouraring.oura' }} onClose={() => undefined} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  expect(screen.getByText(/from Oura with your last month/)).toBeOnTheScreen();
  expect(screen.getByText('It’s a hint about training, not medical advice.')).toBeOnTheScreen();
});

it('the gym-day line fits the 360 dp cover: at most 60 characters (App 1 on #493)', () => {
  for (const line of Object.values(recoveryCopy.line)) expect(line.length).toBeLessThanOrEqual(60);
});

it('words only: no score, readiness, colour, diagnosis or alarm words, and no numbers', () => {
  const all = JSON.stringify(recoveryCopy).toLowerCase();
  expect(all).not.toMatch(/score|readiness|illness|infection|overtrain|abnormal|risk|sick|warning|danger|\bred\b|amber|green|bpm|ms\b|\d/);
  expect(all).toMatch(/not medical advice/);
});

it('nothing of the hint reaches the check-in or the sync: no import of it there', () => {
  const src = path.join(__dirname, '../../../..');
  const offenders: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== '__tests__') walk(p);
      } else if (/\.(ts|tsx)$/.test(e.name) && /health\/recovery|\/recovery\/(hint|store|rules)/.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(src, p));
    }
  };
  for (const dir of ['features/checkin', 'data']) walk(path.join(src, dir));
  expect(offenders).toEqual([]);
});
