#!/usr/bin/env node
/**
 * Creates or updates the repository's labels from .github/labels.yml with
 * `gh label create --force`. Never deletes a label.
 *
 *   node .github/scripts/labels-sync.mjs            # dry run: prints the commands
 *   node .github/scripts/labels-sync.mjs --apply    # runs them (needs `gh auth login` with repo access)
 *   node .github/scripts/labels-sync.mjs --apply --repo owner/name
 *
 * Tested by labels-sync.test.mjs. Run by the PM, by hand (docs/release-labels.md).
 */

const KEYS = ['name', 'color', 'description'];

/** Parses the small YAML subset labels.yml uses: `- name:` starts an entry, then `color:` and `description:`. */
export function parseLabels(text) {
  const labels = [];
  let current = null;
  text.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*(#.*)?$/.test(line)) return;
    const m = /^(- |  )([a-z]+):\s*(.*?)\s*$/.exec(line);
    if (!m) throw new Error(`labels.yml line ${i + 1}: can't read "${line}"`);
    const [, lead, key, rawValue] = m;
    if (!KEYS.includes(key)) throw new Error(`labels.yml line ${i + 1}: unknown key "${key}"`);
    const value = rawValue.replace(/^(["'])(.*)\1$/, '$2');
    if (lead === '- ') {
      if (key !== 'name') throw new Error(`labels.yml line ${i + 1}: an entry starts with "- name:"`);
      current = {};
      labels.push(current);
    } else if (!current) throw new Error(`labels.yml line ${i + 1}: "${key}" outside an entry`);
    if (key in current) throw new Error(`labels.yml line ${i + 1}: "${key}" twice in one entry`);
    current[key] = value;
  });
  return validate(labels);
}

export function validate(labels) {
  const seen = new Set();
  for (const l of labels) {
    for (const k of KEYS) if (!l[k]) throw new Error(`Label ${l.name ?? '(no name)'}: missing ${k}`);
    if (!/^[0-9a-f]{6}$/i.test(l.color)) throw new Error(`Label ${l.name}: color must be 6 hex digits, got "${l.color}"`);
    if (l.description.length > 100) throw new Error(`Label ${l.name}: description over 100 characters`);
    if (seen.has(l.name.toLowerCase())) throw new Error(`Label ${l.name}: listed twice`);
    seen.add(l.name.toLowerCase());
  }
  return labels;
}

/** The argv for one `gh label create --force` call. */
export const ghArgs = (label, repo) => [
  'label', 'create', label.name, '--color', label.color.toLowerCase(), '--description', label.description, '--force',
  ...(repo ? ['--repo', repo] : []),
];

async function main(argv) {
  const { readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const apply = argv.includes('--apply');
  const r = argv.indexOf('--repo');
  const repo = r >= 0 ? argv[r + 1] : undefined;
  const labels = parseLabels(readFileSync(new URL('../labels.yml', import.meta.url), 'utf8'));
  for (const l of labels) {
    const args = ghArgs(l, repo);
    if (!apply) {
      console.log(['gh', ...args.map((a) => (/^[\w:.\/-]+$/.test(a) ? a : JSON.stringify(a)))].join(' '));
      continue;
    }
    execFileSync('gh', args, { stdio: 'inherit' });
  }
  console.log(apply ? `Synced ${labels.length} labels.` : `Dry run: ${labels.length} labels. Add --apply to run these.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
