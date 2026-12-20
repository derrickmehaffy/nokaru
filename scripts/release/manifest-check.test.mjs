// Run with: node --test scripts/release/manifest-check.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseXmltree, parseXml, extract, compare, beyond, report, fgsTypes, protectionLevel, findTool, KINDS, DEFAULT_ALLOWLIST } from './manifest-check.mjs';

const SCRIPT = fileURLToPath(new URL('./manifest-check.mjs', import.meta.url));
const NS = 'http://schemas.android.com/apk/res/android:';

/** aapt2 `dump xmltree` text, in its real format, for a small manifest. */
const XMLTREE = `N: android=http://schemas.android.com/apk/res/android (line=2)
  E: manifest (line=2)
    A: ${NS}versionCode(0x0101021b)=10400
    A: package="app.nokaru.qa" (Raw: "app.nokaru.qa")
      E: uses-permission (line=11)
        A: ${NS}name(0x01010003)="android.permission.INTERNET" (Raw: "android.permission.INTERNET")
      E: uses-permission (line=12)
        A: ${NS}name(0x01010003)="android.permission.READ_EXTERNAL_STORAGE" (Raw: "android.permission.READ_EXTERNAL_STORAGE")
        A: ${NS}maxSdkVersion(0x01010271)=32
      E: uses-permission-sdk-23 (line=13)
        A: ${NS}name(0x01010003)="android.permission.ACCESS_FINE_LOCATION" (Raw: "android.permission.ACCESS_FINE_LOCATION")
      E: uses-permission (line=14)
        A: ${NS}name(0x01010003)="app.nokaru.qa.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" (Raw: "app.nokaru.qa.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
      E: permission (line=15)
        A: ${NS}name(0x01010003)="app.nokaru.qa.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" (Raw: "app.nokaru.qa.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
        A: ${NS}protectionLevel(0x01010009)=0x00000002
      E: application (line=20)
        A: ${NS}name(0x01010003)="app.nokaru.MainApplication" (Raw: "app.nokaru.MainApplication")
          E: activity (line=21)
            A: ${NS}name(0x01010003)="app.nokaru.MainActivity" (Raw: "app.nokaru.MainActivity")
            A: ${NS}exported(0x01010010)=true
              E: intent-filter (line=22)
                  E: action (line=23)
                    A: ${NS}name(0x01010003)="android.intent.action.MAIN" (Raw: "android.intent.action.MAIN")
          E: activity (line=30)
            A: ${NS}name(0x01010003)=".Internal" (Raw: ".Internal")
            A: ${NS}exported(0x01010010)=false
          E: receiver (line=31)
            A: ${NS}name(0x01010003)="LegacyReceiver" (Raw: "LegacyReceiver")
              E: intent-filter (line=32)
          E: service (line=40)
            A: ${NS}name(0x01010003)="app.nokaru.gps.TrackService" (Raw: "app.nokaru.gps.TrackService")
            A: ${NS}exported(0x01010010)=false
            A: ${NS}foregroundServiceType(0x01010599)=0x9
          E: service (line=41)
            A: ${NS}name(0x01010003)="androidx.work.impl.background.systemjob.SystemJobService" (Raw: "androidx.work.impl.background.systemjob.SystemJobService")
            A: ${NS}permission(0x01010006)="android.permission.BIND_JOB_SERVICE" (Raw: "android.permission.BIND_JOB_SERVICE")
            A: ${NS}exported(0x01010010)=true
          E: provider (line=42)
            A: ${NS}name(0x01010003)="com.example.Images" (Raw: "com.example.Images")
            A: ${NS}exported(0x01010010)=0xffffffff
`;

const EXPECTED = {
  permissions: [
    '${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
    'android.permission.ACCESS_FINE_LOCATION (sdk-23)',
    'android.permission.INTERNET',
    'android.permission.READ_EXTERNAL_STORAGE maxSdkVersion=32',
  ],
  declaredPermissions: ['${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION protectionLevel=signature'],
  exported: [
    'activity app.nokaru.MainActivity',
    'provider com.example.Images',
    'receiver app.nokaru.qa.LegacyReceiver (implicit: intent-filter, no android:exported)',
    'service androidx.work.impl.background.systemjob.SystemJobService permission=android.permission.BIND_JOB_SERVICE',
  ],
  foregroundServices: ['service app.nokaru.gps.TrackService: dataSync|location'],
};

/** The same manifest as `apkanalyzer manifest print` would print it (plain XML, names decoded). */
const XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- a comment with <tags> -->
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="app.nokaru.qa" android:versionCode="10400">
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
  <uses-permission-sdk-23 android:name="android.permission.ACCESS_FINE_LOCATION" />
  <uses-permission android:name="app.nokaru.qa.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" />
  <permission android:name="app.nokaru.qa.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" android:protectionLevel="signature" />
  <application android:name="app.nokaru.MainApplication">
    <activity android:name="app.nokaru.MainActivity" android:exported="true">
      <intent-filter><action android:name="android.intent.action.MAIN" /></intent-filter>
    </activity>
    <activity android:name=".Internal" android:exported="false" />
    <receiver android:name="LegacyReceiver"><intent-filter></intent-filter></receiver>
    <service android:name="app.nokaru.gps.TrackService" android:exported="false" android:foregroundServiceType="location|dataSync" />
    <service android:name="androidx.work.impl.background.systemjob.SystemJobService" android:permission="android.permission.BIND_JOB_SERVICE" android:exported="true" />
    <provider android:name="com.example.Images" android:exported="true" />
  </application>
</manifest>
`;

describe('parsing', () => {
  it('reads aapt2 xmltree: nesting, android: names, quoted, numeric and boolean values', () => {
    const root = parseXmltree(XMLTREE);
    const manifest = root.children[0];
    assert.equal(manifest.name, 'manifest');
    assert.equal(manifest.attrs.package, 'app.nokaru.qa');
    assert.equal(manifest.attrs['android:versionCode'], '10400');
    const app = manifest.children.find((c) => c.name === 'application');
    assert.equal(app.children.length, 6);
    assert.equal(app.children[0].attrs['android:exported'], 'true');
    assert.equal(app.children[0].children[0].name, 'intent-filter');
    assert.equal(app.children[0].children[0].children[0].attrs['android:name'], 'android.intent.action.MAIN');
  });

  it('reads apkanalyzer XML: comments, the declaration, self-closing and entities', () => {
    const root = parseXml(XML);
    assert.equal(root.children.length, 1);
    assert.equal(parseXml('<manifest a="x &quot;y&quot; &amp; &lt;z&gt;"/>').children[0].attrs.a, 'x "y" & <z>');
  });

  it('both readers give the same entries', () => {
    assert.deepEqual(extract(parseXmltree(XMLTREE)), EXPECTED);
    assert.deepEqual(extract(parseXml(XML)), EXPECTED);
  });

  it('fails on text with no <manifest>', () => {
    assert.throws(() => extract(parseXmltree('nothing here')), /no <manifest> element/);
  });
});

describe('extract', () => {
  const ex = (inner, pkg = 'app.nokaru') => extract(parseXml(`<manifest package="${pkg}">${inner}</manifest>`));

  it("writes the APK's own package as ${applicationId}, for release and QA alike, and nothing else", () => {
    const inner = '<uses-permission android:name="app.nokaru.C2D"/><uses-permission android:name="app.nokaruX.Y"/>';
    assert.deepEqual(ex(inner).permissions, ['${applicationId}.C2D', 'app.nokaruX.Y']);
    assert.deepEqual(ex(inner.replace('app.nokaru.C2D', 'app.nokaru.qa.C2D'), 'app.nokaru.qa').permissions, ['${applicationId}.C2D', 'app.nokaruX.Y']);
  });

  it('skips components that are not exported, and lists an implicit one', () => {
    const r = ex('<application><service android:name="a.B" android:exported="false"><intent-filter/></service><receiver android:name="a.C"/><receiver android:name="a.D"><intent-filter/></receiver></application>');
    assert.deepEqual(r.exported, ['receiver a.D (implicit: intent-filter, no android:exported)']);
  });

  it('lists a foreground service even when it is not exported, and one with an unknown type bit', () => {
    const r = ex('<application><service android:name="a.F" android:exported="false" android:foregroundServiceType="0x1008"/></application>');
    assert.deepEqual(r.foregroundServices, ['service a.F: location|unknown(0x1000)']);
    assert.deepEqual(r.exported, []);
  });

  it('dedupes and sorts', () => {
    const r = ex('<uses-permission android:name="b"/><uses-permission android:name="a"/><uses-permission android:name="b"/>');
    assert.deepEqual(r.permissions, ['a', 'b']);
  });
});

describe('fgsTypes and protectionLevel', () => {
  it('decodes foregroundServiceType numbers and names', () => {
    assert.deepEqual(fgsTypes('0x8'), ['location']);
    assert.deepEqual(fgsTypes('9'), ['dataSync', 'location']);
    assert.deepEqual(fgsTypes('0x40000000'), ['specialUse']);
    assert.deepEqual(fgsTypes('location|camera'), ['camera', 'location']);
    assert.deepEqual(fgsTypes(''), []);
  });

  it('decodes protectionLevel numbers, keeping flag bits', () => {
    assert.equal(protectionLevel('0x00000002'), 'signature');
    assert.equal(protectionLevel('1'), 'dangerous');
    assert.equal(protectionLevel('0x12'), 'signature|0x10');
    assert.equal(protectionLevel('signature|privileged'), 'signature|privileged');
  });
});

describe('compare and report', () => {
  it('passes identical entries', () => {
    assert.deepEqual(compare(EXPECTED, structuredClone(EXPECTED)), []);
  });

  it('reports additions and removals in every kind', () => {
    const allow = structuredClone(EXPECTED);
    allow.permissions = allow.permissions.filter((p) => p !== 'android.permission.INTERNET');
    allow.permissions.push('android.permission.VIBRATE');
    allow.exported = [];
    allow.foregroundServices = [];
    allow.declaredPermissions.push('x protectionLevel=normal');
    const diffs = compare(EXPECTED, allow);
    assert.deepEqual(
      diffs.map((d) => `${d.kind} ${d.sign} ${d.entry}`),
      [
        'permissions + android.permission.INTERNET',
        'permissions - android.permission.VIBRATE',
        'declaredPermissions - x protectionLevel=normal',
        ...EXPECTED.exported.map((e) => `exported + ${e}`),
        'foregroundServices + service app.nokaru.gps.TrackService: dataSync|location',
      ]
    );
    const lines = report(diffs, 'list.json');
    assert.equal(lines[0], "manifest-check: the APK's manifest differs from list.json:");
    assert.ok(lines.includes('    + android.permission.INTERNET   (in the APK, not allow-listed)'));
    assert.ok(lines.includes('    - android.permission.VIBRATE   (allow-listed, not in the APK)'));
    assert.match(lines.at(-1), /Security review/);
  });

  it('treats a missing kind in the allow-list as empty (everything is new)', () => {
    assert.equal(compare(EXPECTED, {}).length, 10);
  });

  it('never prints a line that starts a workflow command', () => {
    const lines = report([{ kind: 'permissions', sign: '+', entry: 'x\n::error::y' }], 'f');
    for (const l of lines.flatMap((x) => x.split('\n'))) assert.ok(!l.trimStart().startsWith('::'), l);
  });
});

describe('beyond', () => {
  it('lists allow-list entries the trusted list lacks, in every kind', () => {
    const trusted = structuredClone(EXPECTED);
    assert.deepEqual(beyond(EXPECTED, trusted), []);
    const narrower = { ...EXPECTED, permissions: EXPECTED.permissions.slice(1) };
    assert.deepEqual(beyond(narrower, trusted), [], 'a narrower list (an older hotfix) is fine');
    const wider = structuredClone(EXPECTED);
    wider.permissions.push('android.permission.READ_CONTACTS');
    wider.foregroundServices.push('service x.Y: camera');
    assert.deepEqual(beyond(wider, trusted), [
      { kind: 'permissions', entry: 'android.permission.READ_CONTACTS' },
      { kind: 'foregroundServices', entry: 'service x.Y: camera' },
    ]);
    assert.equal(beyond(EXPECTED, {}).length, 10, 'a trusted list missing a kind allows nothing of it');
  });

  it('fails a loosened entry: exact match, so a dropped guard or marker is a new entry', () => {
    const loosen = (kind, from, to) => {
      const l = structuredClone(EXPECTED);
      l[kind] = l[kind].map((e) => (e === from ? to : e));
      return beyond(l, EXPECTED);
    };
    const job = 'service androidx.work.impl.background.systemjob.SystemJobService';
    assert.deepEqual(loosen('exported', `${job} permission=android.permission.BIND_JOB_SERVICE`, job), [{ kind: 'exported', entry: job }]);
    assert.deepEqual(loosen('permissions', 'android.permission.READ_EXTERNAL_STORAGE maxSdkVersion=32', 'android.permission.READ_EXTERNAL_STORAGE'), [
      { kind: 'permissions', entry: 'android.permission.READ_EXTERNAL_STORAGE' },
    ]);
    assert.deepEqual(loosen('permissions', 'android.permission.ACCESS_FINE_LOCATION (sdk-23)', 'android.permission.ACCESS_FINE_LOCATION'), [
      { kind: 'permissions', entry: 'android.permission.ACCESS_FINE_LOCATION' },
    ]);
    assert.deepEqual(loosen('foregroundServices', 'service app.nokaru.gps.TrackService: dataSync|location', 'service app.nokaru.gps.TrackService: camera|dataSync|location'), [
      { kind: 'foregroundServices', entry: 'service app.nokaru.gps.TrackService: camera|dataSync|location' },
    ]);
    assert.deepEqual(loosen('declaredPermissions', EXPECTED.declaredPermissions[0], '${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION protectionLevel=normal'), [
      { kind: 'declaredPermissions', entry: '${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION protectionLevel=normal' },
    ]);
  });
});

describe('findTool', () => {
  let dir;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'manifest-tool-'));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));
  const exe = (p) => {
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, '#!/bin/sh\n');
    chmodSync(p, 0o755);
    return p;
  };

  it('prefers AAPT2, then APKANALYZER, and refuses a path that does not exist', () => {
    const a = exe(join(dir, 'bin/aapt2'));
    assert.deepEqual(findTool({ AAPT2: a }), { kind: 'aapt2', path: a });
    assert.equal(findTool({ AAPT2: join(dir, 'nope') }), null);
    const k = exe(join(dir, 'bin/apkanalyzer'));
    assert.deepEqual(findTool({ APKANALYZER: k }), { kind: 'apkanalyzer', path: k });
  });

  it("picks the newest build-tools' aapt2 by version, not by string", () => {
    const sdk = join(dir, 'sdk');
    for (const v of ['9.0.0', '36.0.0', '37.0.0-rc1', '37.0.0']) exe(join(sdk, 'build-tools', v, 'aapt2'));
    mkdirSync(join(sdk, 'build-tools/40.0.0'), { recursive: true }); // no aapt2 inside
    assert.deepEqual(findTool({ ANDROID_HOME: sdk, PATH: '' }), { kind: 'aapt2', path: join(sdk, 'build-tools/37.0.0/aapt2') });
  });

  it('falls back to aapt2 on PATH, then apkanalyzer, then none', () => {
    const empty = join(dir, 'empty-sdk');
    mkdirSync(empty, { recursive: true });
    const pathDir = join(dir, 'path');
    exe(join(pathDir, 'apkanalyzer'));
    assert.deepEqual(findTool({ ANDROID_HOME: empty, PATH: pathDir }), { kind: 'apkanalyzer', path: join(pathDir, 'apkanalyzer') });
    exe(join(pathDir, 'aapt2'));
    assert.deepEqual(findTool({ ANDROID_HOME: empty, PATH: pathDir }), { kind: 'aapt2', path: join(pathDir, 'aapt2') });
    assert.equal(findTool({ ANDROID_HOME: empty, PATH: join(dir, 'nothing') }), null);
  });
});

describe('the CLI', () => {
  let dir;
  let apk;
  let allowFile;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'manifest-cli-'));
    apk = join(dir, 'app.apk');
    writeFileSync(apk, 'not really an apk; the fake tools ignore it');
    writeFileSync(join(dir, 'xmltree.txt'), XMLTREE);
    writeFileSync(join(dir, 'manifest.xml'), XML);
    // Fake tools: answer only the exact command the script runs
    writeFileSync(join(dir, 'aapt2'), `#!/bin/sh\n[ "$1 $2 $3 $4" = "dump xmltree --file AndroidManifest.xml" ] || exit 9\n/bin/cat "${join(dir, 'xmltree.txt')}"\n`);
    writeFileSync(join(dir, 'apkanalyzer'), `#!/bin/sh\n[ "$1 $2" = "manifest print" ] || exit 9\n/bin/cat "${join(dir, 'manifest.xml')}"\n`);
    writeFileSync(join(dir, 'broken-aapt2'), '#!/bin/sh\necho "W: bad zip" >&2\nexit 1\n');
    for (const t of ['aapt2', 'apkanalyzer', 'broken-aapt2']) chmodSync(join(dir, t), 0o755);
    allowFile = join(dir, 'allow.json');
    writeFileSync(allowFile, JSON.stringify({ _about: ['test'], ...EXPECTED }));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const cli = (args, env = {}) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: '', HOME: dir, ...env } });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it('passes a matching APK, with aapt2 and with apkanalyzer', () => {
    let r = cli([apk, '--allowlist', allowFile], { AAPT2: join(dir, 'aapt2') });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /manifest-check: ok \(aapt2\): 4 permissions, 1 declaredPermissions, 4 exported, 1 foregroundServices match/);
    r = cli([apk, '--allowlist', allowFile], { APKANALYZER: join(dir, 'apkanalyzer') });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /ok \(apkanalyzer\)/);
  });

  it('reads a merged AndroidManifest.xml directly, with no tool at all', () => {
    const xml = join(dir, 'AndroidManifest.xml');
    writeFileSync(xml, XML);
    let r = cli([xml, '--allowlist', allowFile], { ANDROID_HOME: join(dir, 'no-sdk') });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /manifest-check: ok \(merged manifest\): 4 permissions, 1 declaredPermissions, 4 exported, 1 foregroundServices match/);
    // A permission the list doesn't have fails, as with an APK
    writeFileSync(xml, XML.replace('<uses-permission android:name="android.permission.INTERNET" />', '<uses-permission android:name="android.permission.INTERNET" />\n  <uses-permission android:name="android.permission.POST_PROMOTED_NOTIFICATIONS" />'));
    r = cli([xml, '--allowlist', allowFile]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /\+ android\.permission\.POST_PROMOTED_NOTIFICATIONS/);
    // Not a manifest: exit 2, never a pass
    writeFileSync(xml, '<resources/>');
    r = cli([xml, '--allowlist', allowFile]);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /could not read the manifest with merged manifest: no <manifest> element/);
  });

  it('fails a difference with a readable diff', () => {
    const narrow = join(dir, 'narrow.json');
    writeFileSync(narrow, JSON.stringify({ ...EXPECTED, foregroundServices: [], permissions: EXPECTED.permissions.slice(1) }));
    const r = cli([apk, '--allowlist', narrow], { AAPT2: join(dir, 'aapt2') });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /foregroundServices:\n {4}\+ service app\.nokaru\.gps\.TrackService: dataSync\|location {3}\(in the APK, not allow-listed\)/);
    assert.match(r.out, /\+ \$\{applicationId\}\.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION/);
  });

  it('--print gives allow-list JSON that then passes', () => {
    const r = cli([apk, '--print'], { AAPT2: join(dir, 'aapt2') });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(JSON.parse(r.out), EXPECTED);
  });

  it('says NOT RUN and exits 2 without a tool: never a silent pass', () => {
    const r = cli([apk, '--allowlist', allowFile], { ANDROID_HOME: join(dir, 'no-sdk') });
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /manifest-check: NOT RUN: neither aapt2 nor apkanalyzer was found .*the manifest was NOT checked/);
  });

  it('exits 2 on a missing APK, an unreadable manifest, or a bad allow-list', () => {
    let r = cli([join(dir, 'missing.apk')], { AAPT2: join(dir, 'aapt2') });
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /no such file/);
    r = cli([apk, '--allowlist', allowFile], { AAPT2: join(dir, 'broken-aapt2') });
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /could not read the manifest with aapt2/);
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, JSON.stringify({ permissions: [] }));
    r = cli([apk, '--allowlist', bad], { AAPT2: join(dir, 'aapt2') });
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /the allow-list \S*bad\.json has no "declaredPermissions" list/);
    writeFileSync(bad, '{not json');
    r = cli([apk, '--allowlist', bad], { AAPT2: join(dir, 'aapt2') });
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /could not read the allow-list/);
  });
});

describe('the CLI with --within (the release workflow: the release ref inside main)', () => {
  let dir;
  let apk;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'manifest-within-'));
    apk = join(dir, 'app.apk');
    writeFileSync(apk, 'x');
    writeFileSync(join(dir, 'xmltree.txt'), XMLTREE);
    // Answers only for the APK itself, so a list file mistaken for the APK fails
    writeFileSync(join(dir, 'aapt2'), `#!/bin/sh\n[ "$5" = "${apk}" ] || exit 9\n/bin/cat "${join(dir, 'xmltree.txt')}"\n`);
    chmodSync(join(dir, 'aapt2'), 0o755);
    writeFileSync(join(dir, 'release.json'), JSON.stringify(EXPECTED));
    const main = structuredClone(EXPECTED);
    main.permissions.push('android.permission.ACCESS_FINE_LOCATION'); // main has moved on (1.6)
    writeFileSync(join(dir, 'main.json'), JSON.stringify(main));
    const wider = structuredClone(EXPECTED);
    wider.permissions.push('android.permission.READ_CONTACTS');
    writeFileSync(join(dir, 'wider.json'), JSON.stringify(wider));
    writeFileSync(join(dir, 'wider-apk.txt'), '');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: '', HOME: dir, AAPT2: join(dir, 'aapt2') } });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it("passes a release list inside main's, even when main has more (an older hotfix)", () => {
    const r = cli([apk, '--allowlist', join(dir, 'release.json'), '--within', join(dir, 'main.json')]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /manifest-check: ok/);
  });

  it('fails a release list that allows more than main, before reading the APK', () => {
    const r = cli([apk, '--allowlist', join(dir, 'wider.json'), '--within', join(dir, 'main.json')]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /the allow-list \S*wider\.json goes beyond the trusted one \S*main\.json:\n {2}permissions: android\.permission\.READ_CONTACTS/);
    assert.match(r.out, /only allow what the reviewed list on main allows/);
  });

  it('fails closed on a missing or malformed trusted list, or --within without a file', () => {
    let r = cli([apk, '--allowlist', join(dir, 'release.json'), '--within', join(dir, 'nope.json')]);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /could not read the trusted allow-list/);
    writeFileSync(join(dir, 'broken.json'), JSON.stringify({ permissions: [] }));
    r = cli([apk, '--allowlist', join(dir, 'release.json'), '--within', join(dir, 'broken.json')]);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /trusted allow-list \S*broken\.json has no "declaredPermissions" list/);
    r = cli([apk, '--allowlist', join(dir, 'release.json'), '--within']);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /--within needs a file/);
  });

  it("doesn't take the --within file for the APK", () => {
    const r = cli(['--within', join(dir, 'main.json'), '--allowlist', join(dir, 'release.json'), apk]);
    assert.equal(r.status, 0, r.out);
  });
});

describe('the pinned allow-list file', () => {
  it('has every kind, sorted and without duplicates, and says who reviews changes', () => {
    const allow = JSON.parse(readFileSync(DEFAULT_ALLOWLIST, 'utf8'));
    for (const k of KINDS) {
      assert.ok(Array.isArray(allow[k]), k);
      assert.deepEqual(allow[k], [...new Set(allow[k])].sort(), k);
    }
    assert.match(allow._about.join(' '), /Security review/);
  });
});
