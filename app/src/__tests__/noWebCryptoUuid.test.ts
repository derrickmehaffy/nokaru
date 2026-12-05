/**
 * Hermes (the phone's JS engine) has no `crypto.randomUUID`, but Jest's Node does, so a call to it
 * passes every test and crashes on the device (found on the emulator, 1.4.0 workouts). Ids come
 * from data/ids.ts newClientId, which falls back to expo-crypto.
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(__dirname, '..');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : files(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

it('no app code calls crypto.randomUUID outside data/ids.ts', () => {
  const offenders = files(SRC)
    .filter((f) => !f.endsWith(path.join('data', 'ids.ts')))
    .filter((f) => /crypto\s*\.\s*randomUUID|crypto\?\.\s*randomUUID/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(SRC, f));
  expect(offenders).toEqual([]);
});
