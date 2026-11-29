const fs = require('fs');
const os = require('os');
const path = require('path');

const withNetworkSecurity = require('../withNetworkSecurity');
const { allowDevHttp, applyManifest, buildNetworkSecurityConfig } = withNetworkSecurity;

const manifest = () => ({
  manifest: {
    $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
    application: [{ $: { 'android:name': '.MainApplication', 'android:usesCleartextTraffic': 'true' } }],
  },
});
const app = (m) => m.manifest.application[0].$;

/** Runs the plugin's two android mods by hand (manifest + dangerous) against `root`. */
async function runMods(root) {
  const config = withNetworkSecurity({ name: 'n', slug: 'n', android: { package: 'app.nokaru' } });
  const { mods } = config;
  const modRequest = { projectRoot: root, platformProjectRoot: path.join(root, 'android'), platform: 'android' };
  const m = await mods.android.manifest({ modResults: manifest(), modRequest });
  await mods.android.dangerous({ modResults: {}, modRequest });
  return m.modResults;
}

describe('withNetworkSecurity', () => {
  it('is opt-in: only NOKARU_ALLOW_DEV_HTTP=1 allows dev http', () => {
    expect(allowDevHttp({})).toBe(false);
    expect(allowDevHttp({ NOKARU_ALLOW_DEV_HTTP: 'true' })).toBe(false);
    expect(allowDevHttp({ NOKARU_ALLOW_DEV_HTTP: '1' })).toBe(true);
  });

  it('without the opt-in: no cleartext at all, no NSC, no backups', () => {
    const m = manifest();
    app(m)['android:networkSecurityConfig'] = '@xml/old';
    applyManifest(m, { devHttp: false });
    expect(app(m)['android:usesCleartextTraffic']).toBe('false');
    expect(app(m)['android:networkSecurityConfig']).toBeUndefined();
    expect(app(m)['android:allowBackup']).toBe('false');
  });

  it('with the opt-in: the NSC is referenced, cleartext stays off elsewhere, no backups', () => {
    const m = applyManifest(manifest(), { devHttp: true });
    expect(app(m)['android:networkSecurityConfig']).toBe('@xml/network_security_config');
    expect(app(m)['android:usesCleartextTraffic']).toBe('false');
    expect(app(m)['android:allowBackup']).toBe('false');
  });

  it('the NSC allows cleartext only for localhost, 127.0.0.1 and 10.0.2.2', () => {
    const xml = buildNetworkSecurityConfig();
    expect(xml).toMatch(/<base-config cleartextTrafficPermitted="false" \/>/);
    expect(xml.match(/<domain-config/g)).toHaveLength(1);
    const permitted = /<domain-config cleartextTrafficPermitted="true">([\s\S]*?)<\/domain-config>/.exec(xml)[1];
    const domains = [...permitted.matchAll(/<domain includeSubdomains="false">([^<]+)<\/domain>/g)].map((d) => d[1]);
    expect(domains).toEqual(['localhost', '127.0.0.1', '10.0.2.2']);
    expect(xml).not.toMatch(/nokaru\.app/);
  });

  describe.each([
    ['without the opt-in', undefined, false],
    ['with NOKARU_ALLOW_DEV_HTTP=1', '1', true],
  ])('mods %s', (_name, flag, devHttp) => {
    const saved = process.env.NOKARU_ALLOW_DEV_HTTP;
    let root;
    beforeEach(() => {
      if (flag === undefined) delete process.env.NOKARU_ALLOW_DEV_HTTP;
      else process.env.NOKARU_ALLOW_DEV_HTTP = flag;
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'nsc-'));
      fs.mkdirSync(path.join(root, 'android/app/src/main/res/xml'), { recursive: true });
      // A file from an earlier dev prebuild must not survive a release prebuild.
      fs.writeFileSync(path.join(root, 'android/app/src/main/res/xml/network_security_config.xml'), 'stale');
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.NOKARU_ALLOW_DEV_HTTP;
      else process.env.NOKARU_ALLOW_DEV_HTTP = saved;
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('writes the manifest and the xml file accordingly', async () => {
      const out = await runMods(root);
      const a = app(out);
      expect(a['android:usesCleartextTraffic']).toBe('false');
      expect(a['android:allowBackup']).toBe('false');
      const file = path.join(root, 'android/app/src/main/res/xml/network_security_config.xml');
      if (devHttp) {
        expect(a['android:networkSecurityConfig']).toBe('@xml/network_security_config');
        expect(fs.readFileSync(file, 'utf8')).toBe(buildNetworkSecurityConfig());
      } else {
        expect(a['android:networkSecurityConfig']).toBeUndefined();
        expect(fs.existsSync(file)).toBe(false);
      }
    });
  });
});
