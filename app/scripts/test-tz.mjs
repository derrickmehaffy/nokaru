#!/usr/bin/env node
/**
 * `npm run test:tz`: the zone-sensitive suites, each in its own process under its own TZ
 * (TZ is read once per process). Extra args (e.g. CI's `--ci`) go to every run.
 *  - America/New_York: the hours DST cases (the file skips itself in other zones).
 *  - Pacific/Auckland (UTC+13): setup's weigh-in date, a day ahead of UTC at the pinned noon.
 */
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['America/New_York', 'src/features/gyms/__tests__/hours.dst.test.ts'],
  ['Pacific/Auckland', 'src/__tests__/setup.test.tsx'],
];

const extra = process.argv.slice(2);
for (const [tz, path] of RUNS) {
  console.log(`\ntest:tz ${tz}: ${path}`);
  const r = spawnSync('npx', ['jest', path, ...extra], { stdio: 'inherit', env: { ...process.env, TZ: tz } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
