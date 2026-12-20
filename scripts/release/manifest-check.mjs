// Checks a release APK's merged AndroidManifest against a pinned allow-list (Security's 1.6 release
// condition): the permissions it uses, the permissions it declares, its exported components and
// its foreground-service types. Any difference, in either direction, fails with a readable diff.
//
//   node scripts/release/manifest-check.mjs <app.apk>            # check against the allow-list
//   node scripts/release/manifest-check.mjs <app.apk> --print    # print the APK's entries as allow-list JSON
//   node scripts/release/manifest-check.mjs <app.apk> --allowlist <file>
//   node scripts/release/manifest-check.mjs <app.apk> --allowlist <release's file> --within <trusted file>
//   node scripts/release/manifest-check.mjs <AndroidManifest.xml> [--allowlist <file>]
//
// A path ending in .xml is read as a merged manifest (plain XML, as Gradle writes it: android-ci
// checks the release variant's packaged manifest on PRs, without building an APK), so it needs
// neither aapt2 nor apkanalyzer.
//
// --within: the allow-list itself must not go beyond a trusted one (every entry must also be in
// it). The release workflow passes the release ref's list as --allowlist and the workflow
// commit's (main's) as --within: a hotfix from an older tag keeps its own, narrower list, but a
// release ref can never allow anything main's reviewed list doesn't.
//
// Reads the manifest with aapt2 (`dump xmltree`), else apkanalyzer (`manifest print`). Tools: AAPT2
// or APKANALYZER, else the newest $ANDROID_HOME/build-tools/*/aapt2 (or ANDROID_SDK_ROOT,
// ~/Android/Sdk), else PATH. With neither, it prints "NOT RUN" and exits 2: never a silent pass.
// The package name is written as ${applicationId}, so a QA build (app.nokaru.qa) and the release
// (app.nokaru) compare the same. Exit: 0 match, 1 difference, 2 not run or bad input.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_ALLOWLIST = fileURLToPath(new URL('./manifest-allowlist.json', import.meta.url));
export const KINDS = ['permissions', 'declaredPermissions', 'exported', 'foregroundServices'];
const ANDROID_NS = 'http://schemas.android.com/apk/res/android:';
const COMPONENTS = ['activity', 'activity-alias', 'service', 'receiver', 'provider'];

/** android:foregroundServiceType flag bits (ServiceInfo.FOREGROUND_SERVICE_TYPE_*). */
export const FGS_TYPES = {
  dataSync: 0x1,
  mediaPlayback: 0x2,
  phoneCall: 0x4,
  location: 0x8,
  connectedDevice: 0x10,
  mediaProjection: 0x20,
  camera: 0x40,
  microphone: 0x80,
  health: 0x100,
  remoteMessaging: 0x200,
  systemExempted: 0x400,
  shortService: 0x800,
  mediaProcessing: 0x2000,
  specialUse: 0x40000000,
};

/** Parses `aapt2 dump xmltree` text into `{ name, attrs, children }` elements; returns the root. */
export function parseXmltree(text) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [{ indent: -1, node: root }];
  for (const line of text.split(/\r?\n/)) {
    const e = /^(\s*)E: (\S+) \(line=\d+\)/.exec(line);
    if (e) {
      const indent = e[1].length;
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
      const node = { name: e[2], attrs: {}, children: [] };
      stack[stack.length - 1].node.children.push(node);
      stack.push({ indent, node });
      continue;
    }
    const a = /^\s*A: (.+?)(?:\(0x[0-9a-f]+\))?=(.*)$/.exec(line);
    if (a && stack.length > 1) {
      const name = a[1].startsWith(ANDROID_NS) ? `android:${a[1].slice(ANDROID_NS.length)}` : a[1];
      stack[stack.length - 1].node.attrs[name] = attrValue(a[2]);
    }
  }
  return root;
}

function attrValue(raw) {
  const q = /^"((?:[^"\\]|\\.)*)"/.exec(raw);
  if (q) return q[1].replace(/\\(.)/g, '$1');
  return raw.split(' ')[0];
}

const ENTITIES = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" };
const unescape = (s) => s.replace(/&(quot|amp|lt|gt|apos);/g, (_, k) => ENTITIES[k]);

/** Parses plain manifest XML (as `apkanalyzer manifest print` prints it) into the same shape. */
export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const body = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  for (const m of body.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g)) {
    const [, close, name, attrText, selfClose] = m;
    if (close) {
      if (stack.length > 1 && stack[stack.length - 1].name === name) stack.pop();
      continue;
    }
    const attrs = {};
    for (const am of attrText.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) attrs[am[1]] = unescape(am[2]);
    const node = { name, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root;
}

const LEVELS = ['normal', 'dangerous', 'signature', 'signatureOrSystem'];
/** android:protectionLevel as names: aapt2 prints a number (base level plus flag bits), apkanalyzer names. */
export function protectionLevel(value) {
  if (!/^(0x[0-9a-f]+|\d+)$/i.test(value)) return value;
  const n = Number(value) >>> 0;
  const base = LEVELS[n & 0xf] ?? `level(${n & 0xf})`;
  const flags = (n & ~0xf) >>> 0;
  return flags ? `${base}|0x${flags.toString(16)}` : base;
}

const isTrue = (v) => v === 'true' || v === '0xffffffff' || v === '-1';

/** Decodes android:foregroundServiceType (a number, hex, or "a|b" names) into sorted names. */
export function fgsTypes(value) {
  if (value == null || value === '') return [];
  if (/^(0x[0-9a-f]+|\d+)$/i.test(value)) {
    let n = Number(value) >>> 0;
    const names = [];
    for (const [name, bit] of Object.entries(FGS_TYPES)) {
      if ((n & bit) >>> 0 === bit) {
        names.push(name);
        n = (n & ~bit) >>> 0;
      }
    }
    if (n) names.push(`unknown(0x${n.toString(16)})`);
    return names.sort();
  }
  return value
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean)
    .sort();
}

/** The checked entries of a parsed manifest: `{ permissions, declaredPermissions, exported, foregroundServices }`, each sorted. */
export function extract(root) {
  const manifest = root.children.find((c) => c.name === 'manifest');
  if (!manifest) throw new Error('no <manifest> element');
  const pkg = manifest.attrs.package ?? '';
  const ownPkg = (s) => (pkg && (s === pkg || s.startsWith(`${pkg}.`)) ? `\${applicationId}${s.slice(pkg.length)}` : s);
  const className = (n) => (n?.startsWith('.') ? `${pkg}${n}` : n?.includes('.') ? n : `${pkg}.${n}`);
  const out = { permissions: [], declaredPermissions: [], exported: [], foregroundServices: [] };

  for (const el of manifest.children) {
    if (el.name === 'uses-permission' || el.name === 'uses-permission-sdk-23') {
      let entry = ownPkg(el.attrs['android:name']);
      if (el.name === 'uses-permission-sdk-23') entry += ' (sdk-23)';
      if (el.attrs['android:maxSdkVersion']) entry += ` maxSdkVersion=${el.attrs['android:maxSdkVersion']}`;
      out.permissions.push(entry);
    }
    if (el.name === 'permission') {
      const level = el.attrs['android:protectionLevel'];
      out.declaredPermissions.push(`${ownPkg(el.attrs['android:name'])}${level != null ? ` protectionLevel=${protectionLevel(level)}` : ''}`);
    }
  }
  const app = manifest.children.find((c) => c.name === 'application');
  for (const c of app?.children ?? []) {
    if (!COMPONENTS.includes(c.name)) continue;
    const name = className(c.attrs['android:name']);
    const exported = c.attrs['android:exported'];
    const implicit = exported == null && c.children.some((k) => k.name === 'intent-filter');
    if (isTrue(exported) || implicit) {
      const perm = c.attrs['android:permission'];
      out.exported.push(`${c.name} ${name}${perm ? ` permission=${ownPkg(perm)}` : ''}${implicit ? ' (implicit: intent-filter, no android:exported)' : ''}`);
    }
    if (c.name === 'service' && c.attrs['android:foregroundServiceType'] != null) {
      out.foregroundServices.push(`service ${name}: ${fgsTypes(c.attrs['android:foregroundServiceType']).join('|')}`);
    }
  }
  for (const k of KINDS) out[k] = [...new Set(out[k])].sort();
  return out;
}

/** Differences between the APK's entries and the allow-list: `[{ kind, sign: '+'|'-', entry }]`. */
export function compare(actual, allow) {
  const diffs = [];
  for (const kind of KINDS) {
    const have = new Set(actual[kind] ?? []);
    const want = new Set(Array.isArray(allow?.[kind]) ? allow[kind] : []);
    for (const e of [...have].sort()) if (!want.has(e)) diffs.push({ kind, sign: '+', entry: e });
    for (const e of [...want].sort()) if (!have.has(e)) diffs.push({ kind, sign: '-', entry: e });
  }
  return diffs;
}

/** Allow-list entries that a trusted list doesn't have: `[{ kind, entry }]`. */
export function beyond(allow, within) {
  const out = [];
  for (const kind of KINDS) {
    const trusted = new Set(Array.isArray(within?.[kind]) ? within[kind] : []);
    for (const e of [...new Set(allow?.[kind] ?? [])].sort()) if (!trusted.has(e)) out.push({ kind, entry: e });
  }
  return out;
}

/** The diff as plain lines. Entries are JSON-escaped, so nothing in a manifest can start a workflow command. */
export function report(diffs, allowlistPath) {
  const esc = (s) => JSON.stringify(s).slice(1, -1);
  const lines = [`manifest-check: the APK's manifest differs from ${allowlistPath}:`];
  for (const kind of KINDS) {
    const ds = diffs.filter((d) => d.kind === kind);
    if (!ds.length) continue;
    lines.push(`  ${kind}:`);
    for (const d of ds) lines.push(`    ${d.sign} ${esc(d.entry)}   (${d.sign === '+' ? 'in the APK, not allow-listed' : 'allow-listed, not in the APK'})`);
  }
  lines.push('Change the allow-list only with Security review; --print shows the APK as allow-list JSON.');
  return lines;
}

const versionKey = (v) => v.split(/[.-]/).map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
const newer = (a, b) => {
  const ka = versionKey(a);
  const kb = versionKey(b);
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) if ((ka[i] ?? 0) !== (kb[i] ?? 0)) return (ka[i] ?? 0) - (kb[i] ?? 0);
  return 0;
};

/** `{ kind: 'aapt2'|'apkanalyzer', path }` or null. */
export function findTool(env = process.env) {
  if (env.AAPT2) return existsSync(env.AAPT2) ? { kind: 'aapt2', path: env.AAPT2 } : null;
  if (env.APKANALYZER) return existsSync(env.APKANALYZER) ? { kind: 'apkanalyzer', path: env.APKANALYZER } : null;
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || join(homedir(), 'Android/Sdk');
  const bt = join(sdk, 'build-tools');
  if (existsSync(bt)) {
    const versions = readdirSync(bt).filter((v) => existsSync(join(bt, v, 'aapt2'))).sort(newer);
    if (versions.length) return { kind: 'aapt2', path: join(bt, versions[versions.length - 1], 'aapt2') };
  }
  const exists = (p) => Boolean(p) && existsSync(p);
  const onPath = (name) => (env.PATH ?? '').split(':').filter(Boolean).map((dir) => join(dir, name)).find(exists);
  const a = onPath('aapt2');
  if (a) return { kind: 'aapt2', path: a };
  const ana = [join(sdk, 'cmdline-tools/latest/bin/apkanalyzer'), onPath('apkanalyzer')].find(exists);
  return ana ? { kind: 'apkanalyzer', path: ana } : null;
}

/** The APK's checked entries, read with the given tool. */
export function readApk(apk, tool) {
  const opts = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  if (tool.kind === 'aapt2') return extract(parseXmltree(execFileSync(tool.path, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apk], opts)));
  return extract(parseXml(execFileSync(tool.path, ['manifest', 'print', apk], opts)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (n) => {
    const i = args.indexOf(n);
    return i === -1 ? undefined : args[i + 1];
  };
  const apk = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--allowlist' && args[i - 1] !== '--within');
  const allowlistPath = opt('--allowlist') ?? DEFAULT_ALLOWLIST;
  const fail = (msg, code = 2) => {
    console.error(`manifest-check: ${msg}`);
    process.exit(code);
  };
  if (!apk || !existsSync(apk)) fail(`usage: manifest-check.mjs <app.apk | AndroidManifest.xml> [--print] [--allowlist <file>]${apk ? ` (no such file: ${apk})` : ''}`);
  const xml = apk.endsWith('.xml');
  const tool = xml ? { kind: 'merged manifest' } : findTool();
  if (!tool) fail('NOT RUN: neither aapt2 nor apkanalyzer was found (set AAPT2 or ANDROID_HOME); the manifest was NOT checked');
  let actual;
  try {
    actual = xml ? extract(parseXml(readFileSync(apk, 'utf8'))) : readApk(apk, tool);
  } catch (e) {
    fail(`could not read the manifest with ${tool.kind}: ${String(e.message ?? e).split('\n')[0]}`);
  }
  if (args.includes('--print')) {
    console.log(JSON.stringify(actual, null, 2));
    process.exit(0);
  }
  const readList = (path, what) => {
    let list;
    try {
      list = JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
      fail(`could not read the ${what} ${path}: ${String(e.message ?? e).split('\n')[0]}`);
    }
    for (const k of KINDS) if (!Array.isArray(list?.[k])) fail(`the ${what} ${path} has no "${k}" list`);
    return list;
  };
  const allow = readList(allowlistPath, 'allow-list');
  const withinPath = opt('--within');
  if (args.includes('--within')) {
    if (!withinPath) fail('--within needs a file');
    const extra = beyond(allow, readList(withinPath, 'trusted allow-list'));
    if (extra.length) {
      const esc = (x) => JSON.stringify(x).slice(1, -1);
      console.error(`manifest-check: the allow-list ${allowlistPath} goes beyond the trusted one ${withinPath}:`);
      for (const { kind, entry } of extra) console.error(`  ${kind}: ${esc(entry)}`);
      console.error('A release may only allow what the reviewed list on main allows.');
      process.exit(1);
    }
  }
  const diffs = compare(actual, allow);
  if (diffs.length) {
    for (const line of report(diffs, allowlistPath)) console.error(line);
    process.exit(1);
  }
  const counts = KINDS.map((k) => `${actual[k].length} ${k}`).join(', ');
  console.log(`manifest-check: ok (${tool.kind}): ${counts} match the allow-list`);
}
