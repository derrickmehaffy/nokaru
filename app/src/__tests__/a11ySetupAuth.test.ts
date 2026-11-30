/**
 * Setup and sign-up at large font (accessibility sweep, PR 6): the height inputs are 48 dp wide, and
 * the sign-up step circle grows with its number instead of clipping it.
 */
const fs = jest.requireActual<typeof import('fs')>('fs');
const path = jest.requireActual<typeof import('path')>('path');
const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

it('setup height inputs (ft, in) are at least 48 dp wide', () => {
  const src = read('app/setup/1.tsx');
  expect(src).toMatch(/ftInput: \{ minWidth: 48/);
  expect(src).toMatch(/inInput: \{ minWidth: 48/);
});

it('the sign-up step circle has a minimum size, not a fixed one', () => {
  const src = read('auth/ui/aside.tsx');
  expect(src).toMatch(/stepNum: \{ minWidth: 32, minHeight: 32/);
  expect(src).not.toMatch(/stepNum: \{ width: 32, height: 32/);
});
