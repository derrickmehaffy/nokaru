/**
 * The release smoke flows (e2e/smoke, Maestro) don't run in CI yet; this keeps them honest with the
 * code in CI: the shortcut links match the plugin's, the ids they tap exist, and the runner script
 * keeps its guards (emulator only, autoOpen before any Strapi start, output outside the repo).
 */
const fs = jest.requireActual<typeof import('fs')>('fs');
const path = jest.requireActual<typeof import('path')>('path');
const app = path.resolve(__dirname, '../..');
const read = (f: string) => fs.readFileSync(path.join(app, f), 'utf8');

it('flow 08 opens every launcher shortcut, with the same links as the plugin', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SHORTCUTS } = require(path.join(app, 'plugins/withAppShortcuts.js')) as { SHORTCUTS: { url: string }[] };
  const flow = read('e2e/smoke/08-app-shortcuts.yaml');
  expect(SHORTCUTS.length).toBeGreaterThan(0);
  for (const s of SHORTCUTS) expect(flow).toContain(`openLink: "${s.url}"`);
});

it('the sign-in subflow taps ids the login screen has', () => {
  const login = read('src/app/(auth)/login.tsx');
  for (const id of ['login-email', 'login-password']) {
    expect(read('e2e/smoke/common/sign-in.yaml')).toContain(`id: "${id}"`);
    expect(login).toContain(`testID="${id}"`);
  }
});

it('every flow is in the run order', () => {
  const config = read('e2e/smoke/config.yaml');
  const flows = fs.readdirSync(path.join(app, 'e2e/smoke')).filter((f) => /^\d\d-.+\.yaml$/.test(f));
  expect(flows.length).toBe(8);
  for (const f of flows) {
    const name = /^name: (.+)$/m.exec(read(`e2e/smoke/${f}`))?.[1];
    expect(name).toBeTruthy();
    expect(config).toContain(`- "${name}"`);
  }
});

it('smoke.sh goes through adb-emu.sh, checks autoOpen before starting Strapi, and writes output outside the repo', () => {
  const sh = read('scripts/smoke.sh');
  expect(sh).toMatch(/"\$adb_emu" get-state/);
  expect(sh).toMatch(/--device "\$serial"/);
  const check = sh.indexOf('grep -q "autoOpen: false"');
  const start = sh.indexOf('npx strapi start');
  expect(check).toBeGreaterThan(-1);
  expect(start).toBeGreaterThan(check);
  expect(sh).toMatch(/out="\$\{SMOKE_OUTPUT:-\$\(mktemp -d/);
  expect(read('../.gitignore')).toContain('app/e2e/smoke/.output/');
});
