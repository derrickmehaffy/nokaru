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
  expect(flows.length).toBe(9);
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
  // Both the source and the built config (strapi start runs dist/) are checked, before the start
  const start = sh.indexOf('npx strapi start');
  for (const f of ['server/config/admin.ts', 'server/dist/config/admin.js']) {
    const check = sh.indexOf(`grep -q "autoOpen: false" "$repo/${f}"`);
    expect(check).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(check);
  }
  expect(sh).toMatch(/out="\$\{SMOKE_OUTPUT:-\$\(mktemp -d/);
  expect(read('../.gitignore')).toContain('app/e2e/smoke/.output/');
});

it('a built APK runs every flow but the dev-only ones, and a dev client forwards METRO_URL\'s port', () => {
  const sh = read('scripts/smoke.sh');
  expect(sh).toMatch(/"\$adb_emu" install -r "\$apk"/);
  expect(sh).toMatch(/skip="dev-only writes"/);
  expect(sh).toMatch(/skip="\$skip signed-in"/);
  expect(sh).toMatch(/reverse "tcp:\$\{metro_port:-8081\}"/);
  expect(sh).not.toMatch(/reverse tcp:8084/);
  const devOnly = fs
    .readdirSync(path.join(app, 'e2e/smoke'))
    .filter((f) => /^\d\d-.+\.yaml$/.test(f) && /tags:\s*\n\s*- dev-only/.test(read(`e2e/smoke/${f}`)));
  expect(devOnly).toEqual(['06-checkin-dev-seed.yaml']);
});

it('a qa APK (app.nokaru.qa) runs the writes too, against the local server, and never from app/dist', () => {
  const sh = read('scripts/smoke.sh');
  // The package decides: release (read-only) or qa (local server); anything else is refused
  expect(sh).toContain('dump badging "$apk"');
  expect(sh).toMatch(/app\.nokaru\.qa\)\n\s+qa=1/);
  expect(sh).toContain("not app.nokaru or app.nokaru.qa");
  expect(sh).toContain('[ "$qa" = 1 ] && skip="dev-only"');
  expect(sh).toContain('[ -n "$apk" ] && [ "$qa" = 0 ] && needs_server=0');
  expect(sh).toContain('"$app/dist/"*) fail "a qa APK never goes in app/dist');
  // Only one app that answers nokaru:// links
  expect(sh).toContain('both answer nokaru:// links');
  // It reaches the server over loopback (adb reverse on SMOKE_SERVER's port): from Android 17 an
  // app needs ACCESS_LOCAL_NETWORK for 10.0.2.2, which the qa build, like the release, doesn't ask for
  expect(sh).toMatch(/if \[ "\$qa" = 1 \]; then[\s\S]*?"\$adb_emu" reverse "tcp:\$\{server_port:-80\}"/);
  expect(read('scripts/build-qa.sh')).toContain('server="${QA_SERVER_URL:-http://127.0.0.1:1337}"');
  // Every flow (and subflow) runs against the app under test
  expect(sh).toContain('-e APP_ID="$app_id"');
  const files = [
    ...fs.readdirSync(path.join(app, 'e2e/smoke')).filter((f) => f.endsWith('.yaml') && f !== 'config.yaml'),
    ...fs.readdirSync(path.join(app, 'e2e/smoke/common')).map((f) => `common/${f}`),
  ];
  for (const f of files) expect([f, /^appId: (.+)$/m.exec(read(`e2e/smoke/${f}`))?.[1]]).toEqual([f, '${APP_ID}']);
});

it('every launch turns off the dev client\'s floating Tools button and closes its menu (QA on #188)', () => {
  const launch = read('e2e/smoke/common/launch.yaml');
  expect(launch).toMatch(/tapOn: "Tools button"/);
  expect(launch).toMatch(/visible: "Go home"[\s\S]*pressKey: back/);
  // The day menu is tapped by its id, not by a position the gear could cover
  expect(read('e2e/smoke/04-day-off.yaml')).toMatch(/id: "day-menu-button"/);
});

it('only flows tagged writes change data, and the release launch flow is read-only and signed out (PM: no writes on production)', () => {
  const flows = fs.readdirSync(path.join(app, 'e2e/smoke')).filter((f) => /^\d\d-.+\.yaml$/.test(f));
  // Anything that types into the app or saves something must be tagged writes, so --apk skips it
  const writes = /inputText|tapOn: "(Log meal|Save weight|Save|Mark as day off|Seed sample weeks)"|id: "(finish-save|end-workout)"/;
  for (const f of flows) {
    const src = read(`e2e/smoke/${f}`);
    const tagged = /tags:[\s\S]*?- writes/.test(src.split('---')[0]);
    if (writes.test(src)) expect({ f, tagged }).toEqual({ f, tagged: true });
  }
  const launch = read('e2e/smoke/09-release-launch.yaml');
  expect(launch).toMatch(/- read-only/);
  expect(launch).not.toMatch(/writes|signed-in|inputText|sign-in\.yaml/);
});

it('a dev client connects to METRO_URL on any port (QA on #188: the launcher lists Metro by its LAN address)', () => {
  const launch = read('e2e/smoke/common/launch.yaml');
  expect(launch).not.toMatch(/8084\.\*/);
  expect(launch).toMatch(/visible: "New development server"\n\s+commands:\n\s+- tapOn: "New development server"/);
  expect(launch.indexOf('tapOn: "New development server"')).toBeLessThan(launch.indexOf('inputText: ${METRO_URL'));
});

it('a dev-client run talks to a local server only: smoke.sh checks it, and the app shows it before any sign-in (PM ruling on #188)', () => {
  const sh = read('scripts/smoke.sh');
  expect(sh).toMatch(/http:\/\/localhost:\* \| http:\/\/127\.0\.0\.1:\* \| http:\/\/10\.0\.2\.2:\*/);
  expect(sh).toContain('set EXPO_PUBLIC_SERVER_URL to the local server Metro was started with');
  expect(sh).toContain('-e LOCAL_SERVER="$local_server"');
  // The check comes before Maestro runs
  expect(sh.indexOf('local_server=true')).toBeLessThan(sh.indexOf('"$maestro" --device'));
  const pill = /when:\n\s+true: \$\{LOCAL_SERVER == 'true'\}\n\s+commands:\n.*\n\s+- assertNotVisible: "\.\*No server set\.\*"\n\s+- assertVisible:\n\s+id: "dev-pill"\n\s+text: "Developer server \(localhost\|127\\\\\.0\\\\\.0\\\\\.1\|10\\\\\.0\\\\\.2\\\\\.2\)\(:\[0-9\]\+\)\?"/;
  expect(read('e2e/smoke/common/launch.yaml')).toMatch(pill);
  const signIn = read('e2e/smoke/common/sign-in.yaml');
  expect(signIn).toMatch(pill);
  expect(signIn.indexOf('dev-pill')).toBeLessThan(signIn.indexOf('login-email'));
});

it('--apk replaces a dev client of another signature, and needs no local server (QA on #188)', () => {
  const sh = read('scripts/smoke.sh');
  expect(sh).toContain('*INSTALL_FAILED_UPDATE_INCOMPATIBLE*)');
  expect(sh).toContain('"$adb_emu" uninstall "$app_id"');
  expect(sh).toContain('[ -n "$apk" ] && [ "$qa" = 0 ] && needs_server=0');
});

it("flow 07 asserts the connector's current address (QA on #188: it moved to /api/fitness/mcp in #197)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { MCP_PATH } = require('../features/claudeAccess/copy') as { MCP_PATH: string };
  expect(read('e2e/smoke/07-claude-access-empty.yaml')).toContain(`assertVisible: ".*${MCP_PATH}"`);
});
