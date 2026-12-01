const fs = require('fs');
const os = require('os');
const path = require('path');

const withAppShortcuts = require('../withAppShortcuts');
const { SHORTCUTS, ICON_FILL, applyManifest, applyStrings, buildIconXml, buildShortcutsXml } = withAppShortcuts;

/** WCAG contrast ratio of a #RRGGBB colour against white. */
function contrastOnWhite(hex) {
  const lin = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return 1.05 / (l + 0.05);
}

const manifest = () => ({
  manifest: {
    $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
    application: [
      {
        $: { 'android:name': '.MainApplication' },
        activity: [
          {
            $: { 'android:name': '.MainActivity' },
            'intent-filter': [
              {
                action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
              },
            ],
          },
        ],
      },
    ],
  },
});
const mainActivity = (m) => m.manifest.application[0].activity[0];

/** Runs the plugin's three android mods by hand against `root`. */
async function runMods(root) {
  const config = withAppShortcuts({ name: 'n', slug: 'n', android: { package: 'app.nokaru' } });
  const { mods } = config;
  const modRequest = { projectRoot: root, platformProjectRoot: path.join(root, 'android'), platform: 'android' };
  const m = await mods.android.manifest({ modResults: manifest(), modRequest });
  const s = await mods.android.strings({ modResults: { resources: { string: [{ $: { name: 'app_name' }, _: 'Nokaru' }] } }, modRequest });
  await mods.android.dangerous({ modResults: {}, modRequest });
  return { manifest: m.modResults, strings: s.modResults };
}

describe('withAppShortcuts', () => {
  it('icons are dark enough for the launcher\'s white disc (at least 3:1, non-text contrast)', () => {
    expect(contrastOnWhite(ICON_FILL)).toBeGreaterThanOrEqual(3);
    expect(buildIconXml('M0 0h24v24H0z')).toContain(`android:fillColor="#FF${ICON_FILL.slice(1)}"`);
  });

  it('three shortcuts in order: Log food, Log weight, Start workout (Snap ones wait for the camera)', () => {
    expect(SHORTCUTS.map((s) => s.label)).toEqual(['Log food', 'Log weight', 'Start workout']);
    expect(SHORTCUTS.map((s) => s.url)).toEqual(['nokaru:///?focus=log', 'nokaru:///progress?focus=weight', 'nokaru:///gym/day']);
  });

  it('every intent is a VIEW deep link pinned to this app (no other app can answer it)', () => {
    const xml = buildShortcutsXml('app.nokaru');
    expect(xml.match(/<shortcut\b/g)).toHaveLength(3);
    expect(xml.match(/android:action="android.intent.action.VIEW"/g)).toHaveLength(3);
    expect(xml.match(/android:targetPackage="app.nokaru"/g)).toHaveLength(3);
    expect(xml.match(/android:targetClass="app.nokaru.MainActivity"/g)).toHaveLength(3);
    // Only the app's own scheme, and no parameter that could write anything
    for (const m of xml.matchAll(/android:data="([^"]+)"/g)) {
      expect(m[1]).toMatch(/^nokaru:\/\/\/(\?focus=log|progress\?focus=weight|gym\/day)$/);
    }
    // Labels are string resources, as Android requires
    expect(xml).toContain('android:shortcutShortLabel="@string/shortcut_log_food_short"');
  });

  it('adds the meta-data to the launcher activity once', () => {
    const m = manifest();
    applyManifest(m);
    applyManifest(m);
    expect(mainActivity(m)['meta-data']).toEqual([{ $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/shortcuts' } }]);
  });

  it('adds the labels without touching other strings, and re-running replaces them', () => {
    const s = { resources: { string: [{ $: { name: 'app_name' }, _: 'Nokaru' }] } };
    applyStrings(s);
    applyStrings(s);
    const byName = Object.fromEntries(s.resources.string.map((x) => [x.$.name, x._]));
    expect(byName).toMatchObject({
      app_name: 'Nokaru',
      shortcut_log_food_short: 'Log food',
      shortcut_start_workout_long: 'Start today’s workout',
    });
    expect(s.resources.string).toHaveLength(1 + SHORTCUTS.length * 2);
  });

  it('prebuild writes shortcuts.xml and one drawable per shortcut', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shortcuts-'));
    const { manifest: m } = await runMods(root);
    const res = path.join(root, 'android', 'app', 'src', 'main', 'res');
    expect(fs.readFileSync(path.join(res, 'xml', 'shortcuts.xml'), 'utf8')).toBe(buildShortcutsXml('app.nokaru'));
    for (const s of SHORTCUTS) {
      const icon = fs.readFileSync(path.join(res, 'drawable', `${s.icon}.xml`), 'utf8');
      expect(icon).toContain('<vector');
    }
    expect(mainActivity(m)['meta-data']).toHaveLength(1);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('refuses a config without an Android package', () => {
    expect(() => withAppShortcuts({ name: 'n', slug: 'n' })).toThrow('android.package is required');
  });
});
