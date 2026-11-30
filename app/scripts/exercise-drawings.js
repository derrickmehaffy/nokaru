#!/usr/bin/env node
/**
 * Generates react-native-svg components (Svg, G and Path only) from the exercise drawings' SVG
 * sources in assets/exercises, so the app never fetches or parses SVG markup at runtime (SEC-038).
 * Security's conditions for this generator (the Everkinetic drawings):
 *  - a minimal hand-written parser: DOCTYPE, ENTITY, comments, processing instructions, CDATA and
 *    any `&` are refused, never expanded;
 *  - elements svg, g and path only; attributes and values from a strict allowlist (below);
 *  - every value is emitted as a JSX string literal through JSON.stringify: no raw interpolation,
 *    no spreads;
 *  - every source must match sources.json (upstream path and sha256), or the build fails.
 *
 *   node scripts/exercise-drawings.js           write src/features/gym/drawings/
 *   node scripts/exercise-drawings.js --check   exit 1 when the generated files differ (CI)
 */
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.resolve(__dirname, '..');
const SRC = path.join(APP, 'assets/exercises');
const OUT = path.join(APP, 'src/features/gym/drawings');

const MAX_D = 64 * 1024;
const MAX_DRAWING = 256 * 1024;
const NUM = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const RE = {
  viewBox: new RegExp(`^\\s*${NUM}(?:[\\s,]+${NUM}){3}\\s*$`),
  // The root's width and height: a number, optionally px or pt. Checked, then dropped (the app sizes the drawing).
  size: new RegExp(`^${NUM}(?:px|pt)?$`),
  number: new RegExp(`^${NUM}$`),
  paint: /^(?:none|currentColor|#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})$/,
  transform: new RegExp(`^\\s*(?:(?:matrix|translate|scale|rotate)\\(\\s*${NUM}(?:[\\s,]+${NUM})*\\s*\\)\\s*)+$`),
  d: /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/,
};
const XMLNS = 'http://www.w3.org/2000/svg';

/** Allowed attributes per element, each with its check. `drop` ones are checked, then not emitted. */
const ATTRS = {
  svg: { viewBox: { re: RE.viewBox }, xmlns: { eq: XMLNS, drop: true }, width: { re: RE.size, drop: true }, height: { re: RE.size, drop: true } },
  g: { fill: { re: RE.paint }, stroke: { re: RE.paint }, 'stroke-width': { re: RE.number }, transform: { re: RE.transform } },
  path: { d: { re: RE.d, max: MAX_D }, fill: { re: RE.paint }, stroke: { re: RE.paint }, 'stroke-width': { re: RE.number }, transform: { re: RE.transform } },
};
const PROP = { 'stroke-width': 'strokeWidth' };
const TAG = { svg: 'Svg', g: 'G', path: 'Path' };

class DrawingError extends Error {}
const fail = (msg) => {
  throw new DrawingError(msg);
};

/** Parses one drawing into { name, attrs, children } nodes, or throws a DrawingError. */
function parseSvg(text) {
  if (Buffer.byteLength(text, 'utf8') > MAX_DRAWING) fail(`drawing larger than ${MAX_DRAWING} bytes`);
  if (/<!/.test(text)) fail('DOCTYPE, ENTITY, comments and CDATA are refused');
  if (/<\?/.test(text)) fail('processing instructions (and XML declarations) are refused');
  if (/&/.test(text)) fail('entity and character references are refused');
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=<>"'/]+="[^"<>]*")*)\s*(\/?)>/y;
  const attr = /\s+([^\s=<>"'/]+)="([^"<>]*)"/g;
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const between = text.slice(i, lt === -1 ? text.length : lt);
    if (between.trim()) fail('text content is refused');
    if (lt === -1) break;
    tag.lastIndex = lt;
    const m = tag.exec(text);
    if (!m) fail(`unreadable markup at ${lt}`);
    const [, close, name, rawAttrs, selfClose] = m;
    if (!Object.prototype.hasOwnProperty.call(ATTRS, name)) fail(`element <${name}> is refused`);
    if (close) {
      if (rawAttrs.trim() || selfClose) fail(`malformed </${name}>`);
      const top = stack.pop();
      if (!top || top.name !== name) fail(`mismatched </${name}>`);
    } else {
      const attrs = {};
      for (const [, key, value] of rawAttrs.matchAll(attr)) {
        const rule = ATTRS[name][key];
        if (!rule) fail(`attribute ${key} on <${name}> is refused`);
        if (Object.prototype.hasOwnProperty.call(attrs, key)) fail(`duplicate ${key} on <${name}>`);
        if (rule.eq !== undefined ? value !== rule.eq : !rule.re.test(value)) fail(`${key}="${value.slice(0, 40)}" on <${name}> is refused`);
        if (rule.max && Buffer.byteLength(value, 'utf8') > rule.max) fail(`${key} on <${name}> is larger than ${rule.max} bytes`);
        attrs[key] = value;
      }
      const parent = stack[stack.length - 1];
      if (name === 'svg' ? parent !== root || root.children.length > 0 : parent === root) fail(`<${name}> is not allowed here`);
      if (parent.name === 'path') fail('<path> has no children');
      const node = { name, attrs, children: [] };
      parent.children.push(node);
      if (!selfClose) stack.push(node);
    }
    i = tag.lastIndex;
  }
  if (stack.length !== 1) fail('unclosed element');
  const svg = root.children[0];
  if (!svg) fail('no <svg>');
  if (!svg.attrs.viewBox) fail('<svg> needs a viewBox');
  return svg;
}

function emitNode(node, depth) {
  const pad = '  '.repeat(depth);
  const props = Object.entries(node.attrs)
    .filter(([k]) => !ATTRS[node.name][k].drop)
    .map(([k, v]) => ` ${PROP[k] ?? k}={${JSON.stringify(v)}}`)
    .join('');
  const tag = TAG[node.name];
  if (node.name === 'svg') {
    const kids = node.children.map((c) => emitNode(c, depth + 1)).join('\n');
    return `${pad}<Svg width={width} height={height}${props}>\n${kids}\n${pad}</Svg>`;
  }
  if (!node.children.length) return `${pad}<${tag}${props} />`;
  return `${pad}<${tag}${props}>\n${node.children.map((c) => emitNode(c, depth + 1)).join('\n')}\n${pad}</${tag}>`;
}

const componentName = (file) => 'Ek' + file.replace(/\.svg$/, '').split(/[^A-Za-z0-9]+/).map((p) => p[0].toUpperCase() + p.slice(1)).join('');

/** One generated .tsx for a drawing. */
function emitTsx(svg, { file, upstream, sha256 }) {
  const name = componentName(file);
  const used = new Set();
  const walk = (n) => {
    used.add(TAG[n.name]);
    n.children.forEach(walk);
  };
  walk(svg);
  const named = ['G', 'Path'].filter((t) => used.has(t));
  return [
    `// Generated by scripts/exercise-drawings.js from assets/exercises/${file}. Do not edit.`,
    `// Source: ${upstream} (sha256 ${sha256}).`,
    '// Everkinetic (everkinetic.com, Greg Priday), CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/.',
    '// Converted from SVG to react-native-svg elements; otherwise unmodified.',
    `import Svg${named.length ? `, { ${named.join(', ')} }` : ''} from 'react-native-svg';`,
    '',
    `export default function ${name}({ width, height }: { width: number | \`\${number}%\`; height: number | \`\${number}%\` }) {`,
    '  return (',
    emitNode(svg, 2),
    '  );',
    '}',
    '',
  ].join('\n');
}

function emitIndex(files) {
  return [
    '// Generated by scripts/exercise-drawings.js. Do not edit.',
    "import type { ComponentType } from 'react';",
    '',
    ...files.map((f) => `import ${componentName(f)} from './${f.replace(/\.svg$/, '')}';`),
    '',
    'export type DrawingSize = { width: number | `${number}%`; height: number | `${number}%` };',
    '',
    '/** Each SVG source (assets/exercises) as its generated component. */',
    'export const DRAWINGS: Readonly<Record<string, ComponentType<DrawingSize>>> = {',
    ...files.map((f) => `  ${JSON.stringify(f)}: ${componentName(f)},`),
    '};',
    '',
  ].join('\n');
}

/** Every output file (relative to OUT) and its contents, from the committed sources. */
function generate() {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'sources.json'), 'utf8'));
  const byFile = new Map(manifest.sources.map((s) => [s.file, s]));
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.svg')).sort();
  for (const s of manifest.sources) if (!files.includes(s.file)) fail(`sources.json lists ${s.file}, which isn't in assets/exercises`);
  const out = new Map();
  for (const file of files) {
    const meta = byFile.get(file);
    if (!meta) fail(`${file} has no row in sources.json`);
    const bytes = fs.readFileSync(path.join(SRC, file));
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sha !== meta.sha256) fail(`${file}: sha256 ${sha} doesn't match sources.json`);
    let svg;
    try {
      svg = parseSvg(bytes.toString('utf8'));
    } catch (e) {
      throw new DrawingError(`${file}: ${e.message}`);
    }
    out.set(file.replace(/\.svg$/, '.tsx'), emitTsx(svg, meta));
  }
  out.set('index.ts', emitIndex(files));
  return out;
}

function main() {
  const check = process.argv.includes('--check');
  const out = generate();
  const existing = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => /\.tsx?$/.test(f)) : [];
  if (check) {
    const stale = [...out].filter(([f, body]) => !fs.existsSync(path.join(OUT, f)) || fs.readFileSync(path.join(OUT, f), 'utf8') !== body).map(([f]) => f);
    const extra = existing.filter((f) => !out.has(f));
    if (stale.length || extra.length) {
      console.error(`exercise drawings out of date (${[...stale, ...extra].join(', ')}): run npm run drawings`);
      process.exit(1);
    }
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of existing) if (!out.has(f)) fs.unlinkSync(path.join(OUT, f));
  for (const [f, body] of out) fs.writeFileSync(path.join(OUT, f), body);
}

module.exports = { parseSvg, emitTsx, generate, DrawingError, MAX_D, MAX_DRAWING };
if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(`exercise-drawings: ${e.message}`);
    process.exit(1);
  }
}
