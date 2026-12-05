#!/usr/bin/env node
/**
 * `npm run test:tz`: the zone-sensitive suites, each in its own process under its own TZ
 * (TZ is read once per process). Extra args (e.g. CI's `--ci`) go to every run. Every
 * zone runs even if an earlier one fails; the exit status is the worst one.
 *  - America/New_York: the hours DST cases (the file skips itself in other zones).
 *  - Pacific/Auckland (UTC+13): setup's weigh-in date, a day ahead of UTC at the pinned noon;
 *    the Monday check-in banner's Monday boundary and the check-in sheet's completion time and
 *    week (the profile in the process zone there), and the offline profile patch's check-in answers.
 *  - America/New_York and Pacific/Auckland: the check-in's steps week alignment (daily_steps, PR 13)
 *    and readSteps' device-local days.
 *  - America/Los_Angeles (UTC-8/-7): the owner's own zone, behind UTC, where an early-UTC instant is
 *    still the day before. The same date suites run there; CI also runs the whole suite there
 *    (android-ci.yml, app-tests-owner-tz).
 *  - America/Los_Angeles and Pacific/Auckland: an activity's enrichment readAt (the phone's zone
 *    with its offset, the same instant everywhere).
 *  - America/Los_Angeles and Pacific/Auckland: the gym's dates follow a UTC profile, not the phone
 *    (profileDate.test.tsx: the session's localDate, readiness, the incline walk's days; and
 *    todaySessionRow.test.tsx: Today's saved-session row; moveSummaryProfileDay.test.tsx, in Los
 *    Angeles only: Move's gym pick, trip and readiness re-check; sessionReview.test.tsx: the
 *    session review's day; repeat.test.ts: a repeat's source and new session days), and so do
 *    the check-in's week, due check and weekOf, while its steps keep the phone's days
 *    (checkin/profileDay.test.tsx).
 */
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['America/New_York', 'src/features/gyms/__tests__/hours.dst.test.ts'],
  ['Pacific/Auckland', 'src/__tests__/setup.test.tsx'],
  ['Pacific/Auckland', 'src/features/checkin/__tests__/banner.test.tsx'],
  ['Pacific/Auckland', 'src/features/checkin/__tests__/sheet.test.tsx'],
  ['Pacific/Auckland', 'src/features/checkin/__tests__/profilePatch.test.ts'],
  ['America/New_York', 'src/features/checkin/__tests__/steps.test.ts'],
  ['Pacific/Auckland', 'src/features/checkin/__tests__/steps.test.ts'],
  ['America/New_York', 'src/features/health/__tests__/readSteps.test.ts'],
  ['Pacific/Auckland', 'src/features/health/__tests__/readSteps.test.ts'],
  ['America/New_York', 'src/features/checkin/__tests__/targets.test.tsx'],
  ['Pacific/Auckland', 'src/features/checkin/__tests__/targets.test.tsx'],
  ['Pacific/Auckland', 'src/features/activity/__tests__/enrichment.test.ts'],
  ['America/Los_Angeles', 'src/__tests__/setup.test.tsx'],
  ['America/Los_Angeles', 'src/features/checkin/__tests__/banner.test.tsx'],
  ['America/Los_Angeles', 'src/features/checkin/__tests__/sheet.test.tsx'],
  ['America/Los_Angeles', 'src/features/checkin/__tests__/profilePatch.test.ts'],
  ['America/Los_Angeles', 'src/features/checkin/__tests__/steps.test.ts'],
  ['America/Los_Angeles', 'src/features/health/__tests__/readSteps.test.ts'],
  ['America/Los_Angeles', 'src/features/checkin/__tests__/targets.test.tsx'],
  ['America/Los_Angeles', 'src/features/activity/__tests__/enrichment.test.ts'],
  ['America/Los_Angeles', 'src/features/gym/__tests__/profileDate.test.tsx'],
  ['Pacific/Auckland', 'src/features/gym/__tests__/profileDate.test.tsx'],
  ['America/Los_Angeles', 'src/features/gym/__tests__/todaySessionRow.test.tsx'],
  ['Pacific/Auckland', 'src/features/gym/__tests__/todaySessionRow.test.tsx'],
  ['America/Los_Angeles', 'src/features/checkin/__tests__/profileDay.test.tsx'],
  ['Pacific/Auckland', 'src/features/checkin/__tests__/profileDay.test.tsx'],
  ['America/Los_Angeles', 'src/features/gym/__tests__/moveSummaryProfileDay.test.tsx'],
  ['America/Los_Angeles', 'src/features/gym/__tests__/sessionReview.test.tsx'],
  ['Pacific/Auckland', 'src/features/gym/__tests__/sessionReview.test.tsx'],
  ['America/Los_Angeles', 'src/features/gym/__tests__/repeat.test.ts'],
  ['Pacific/Auckland', 'src/features/gym/__tests__/repeat.test.ts'],
  // P11 recovery line: shown and dismissed by the profile's local date, never the device's
  ['America/Los_Angeles', 'src/features/gym/__tests__/recoveryLine.test.tsx'],
  ['Pacific/Auckland', 'src/features/gym/__tests__/recoveryLine.test.tsx'],
];

const extra = process.argv.slice(2);
// Every zone runs, even after a failure, so one CI run reports all of them; the exit
// status is the worst one (a run killed by a signal counts as 1).
let worst = 0;
for (const [tz, path] of RUNS) {
  console.log(`\ntest:tz ${tz}: ${path}`);
  const r = spawnSync('npx', ['jest', path, ...extra], { stdio: 'inherit', env: { ...process.env, TZ: tz } });
  const status = r.status ?? 1;
  if (status !== 0) console.log(`test:tz ${tz}: failed (exit ${status})`);
  worst = Math.max(worst, status);
}
process.exit(worst);
