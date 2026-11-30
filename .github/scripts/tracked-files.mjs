// Fails when the repository tracks a symlink or anything under a node_modules directory.
// App B's #240 committed `app/node_modules` as a symlink to a local worktree path: that breaks
// installs and CI for everyone, and leaks a local path. Run: node .github/scripts/tracked-files.mjs
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SYMLINK_MODE = '120000';
const NODE_MODULES = /(^|\/)node_modules(\/|$)/;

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
  }
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = execFileSync('git', ['ls-files', '-s', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const found = problems(out);
  for (const { path, reason } of found) console.error(`::error file=${path}::${path} ${reason}; remove it from the repository (git rm --cached) and add it to .gitignore`);
  if (found.length > 0) {
    console.error(`${found.length} tracked path(s) must not be committed: symlinks and node_modules.`);
    process.exit(1);
  }
  console.log('No tracked symlinks or node_modules paths.');
}
