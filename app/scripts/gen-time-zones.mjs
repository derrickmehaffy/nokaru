#!/usr/bin/env node
// The time zone list the app bundles (Settings › Appearance & units › Time zone, preferences.md §6):
// Hermes on the phone has no Intl.supportedValuesOf, so the search needs a list of its own. Made
// from this Node's own IANA data, never downloaded (PM 2026-12-18), plus UTC, which the runtime
// list leaves out. The phone still checks each name it shows with Intl.DateTimeFormat, so a name its
// runtime can't use never appears. Re-run after a Node upgrade:
//
//   node app/scripts/gen-time-zones.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '../src/features/settings/timeZones.json');
const names = [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC'])].sort();
writeFileSync(out, `${JSON.stringify(names, null, 0)}\n`);
console.log(`gen-time-zones: ${names.length} names (Node ${process.version}) -> ${out}`);
