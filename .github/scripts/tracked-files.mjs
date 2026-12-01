// Fails when the repository tracks a symlink or anything under a node_modules directory.
// App B's #240 committed `app/node_modules` as a symlink to a local worktree path: that breaks
// installs and CI for everyone, and leaks a local path. Run: node .github/scripts/tracked-files.mjs
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SYMLINK_MODE = '120000';
const NODE_MODULES = /(^|\/)node_modules(\/|$)/;
// C0 controls and DEL: a path with one can't be printed safely, and is never intended
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The problems in `git ls-files -s -z` output: one `<mode> <object> <stage>\t<path>` record per
 * NUL. Returns `{ path, reason }` for each symlink and each path with a node_modules segment.
 */
export function problems(lsFilesStaged) {
  const found = [];
  for (const record of lsFilesStaged.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const mode = record.slice(0, record.indexOf(' '));
    const path = record.slice(tab + 1);
    if (mode === SYMLINK_MODE) found.push({ path, reason: 'is a symlink' });
    else if (NODE_MODULES.test(path)) found.push({ path, reason: 'is under node_modules' });
    else if (CONTROL.test(path)) found.push({ path, reason: 'has a control character in its name' });
  }
  return found;
}

/**
 * The report, as plain lines. No workflow commands (`::error` and the like): a path is printed
 * JSON-quoted, so a newline, a carriage return or `::` in a file name can never start a line of its
 * own and be read by the runner as a command (QA 1's Low on #241).
 */
export function report(found) {
  return [
    ...found.map(({ path, reason }) => `${JSON.stringify(path)} ${reason}: remove it from the repository (git rm --cached) and add it to .gitignore`),
    `${found.length} tracked path(s) must not be committed: symlinks, node_modules and names with control characters.`,
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = execFileSync('git', ['ls-files', '-s', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const found = problems(out);
  if (found.length > 0) {
    for (const line of report(found)) console.error(line);
    process.exit(1);
  }
  console.log('No tracked symlinks or node_modules paths.');
}
