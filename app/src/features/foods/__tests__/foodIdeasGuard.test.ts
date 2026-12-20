/**
 * The eating-disorder setting is never on the Claude connector (Security's build notes on #575,
 * profile.md `eatingDisorderSafe`). The server refuses it on every connector path; on the app side it
 * travels only in the profile PUT (state/profilePatch.ts sends whatever the patch holds, and
 * profileInputOf never copies it from the server's copy). This guard keeps the field's name out of
 * every other app file: no connector screen (claudeAccess/**), no live gym snapshot or voice
 * command (gym/live/**), no log, no widget. A new use needs a reason, and an edit here.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..', '..', '..');
const ALLOWED = [
  'features/appConfig/appConfig.ts', // the app-config flag that offers the switch
  'features/foods/foodIdeas.tsx', // the gate the suggestions mount behind
  'features/foods/FoodIdeasRow.tsx', // the Settings switch: one profile patch
  // #1049: the check-in reads it from the profile and passes it only to the shared, on-device check-in
  // decision and steps ramp (never sent, logged or shown); the one place outside foods/ that names it
  'features/checkin/inputs.ts',
];

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === '__tests__' || f === 'node_modules' ? [] : files(p);
    return /\.tsx?$/.test(f) ? [p] : [];
  });

it('only the flag, the gate and the Settings switch name eatingDisorderSafe', () => {
  const naming = files(SRC)
    .filter((p) => readFileSync(p, 'utf8').includes('eatingDisorderSafe'))
    .map((p) => relative(SRC, p).split('\\').join('/'))
    .sort();
  expect(naming).toEqual([...ALLOWED].sort());
});
