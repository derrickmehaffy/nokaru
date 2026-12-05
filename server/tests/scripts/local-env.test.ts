/**
 * scripts/local-env.sh (security's checklist): fresh CSPRNG secrets, mode 600, development only, no
 * overwrite without --force, never through a symlink, and only the path printed. Each case runs the
 * script from a copy in a throwaway git repo, so no real .env is ever touched.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVER = join(__dirname, '..', '..');
let root: string;
let server: string;

const run = (...args: string[]) => spawnSync('bash', [join(server, 'scripts', 'local-env.sh'), ...args], { encoding: 'utf8', env: runEnv });
/** The environment the script runs with; a test may put a stub `openssl` first on PATH. */
let runEnv: NodeJS.ProcessEnv = process.env;
/** Every secret the script asks for comes back as this hex (for checks that must not trip on a secret). */
const forceSecret = (hex: string) => {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'openssl'), `#!/bin/sh\necho ${hex}\n`, { mode: 0o755 });
  runEnv = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` };
};
const envOf = (text: string) =>
  Object.fromEntries(text.split('\n').filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const SECRETS = ['API_TOKEN_SALT', 'ADMIN_JWT_SECRET', 'TRANSFER_TOKEN_SALT', 'JWT_SECRET', 'ENCRYPTION_KEY', 'END_USERS_SECRET'];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'local-env-'));
  server = join(root, 'server');
  mkdirSync(join(server, 'scripts'), { recursive: true });
  copyFileSync(join(SERVER, 'scripts', 'local-env.sh'), join(server, 'scripts', 'local-env.sh'));
  copyFileSync(join(SERVER, '.env.example'), join(server, '.env.example'));
  writeFileSync(join(root, '.gitignore'), '.env\n');
  execFileSync('git', ['init', '-q', root]);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  runEnv = process.env;
});

it('writes server/.env, mode 600, printing only its path', () => {
  const out = run('--port', '1340');
  expect(out.status).toBe(0);
  expect(out.stdout.trim()).toBe(join(server, '.env'));
  expect(out.stderr).toBe('');
  expect(statSync(join(server, '.env')).mode & 0o777).toBe(0o600);
  const env = envOf(readFileSync(join(server, '.env'), 'utf8'));
  // No value reaches stdout
  for (const key of [...SECRETS, 'APP_KEYS']) expect(out.stdout).not.toContain(env[key]);
});

it('every secret is fresh, long and distinct; no placeholder survives; a second run gives new ones', () => {
  run();
  const first = envOf(readFileSync(join(server, '.env'), 'utf8'));
  const keys = first.APP_KEYS.split(',');
  expect(keys).toHaveLength(4);
  const all = [...keys, ...SECRETS.map((k) => first[k])];
  for (const value of all) expect(value).toMatch(/^[0-9a-f]{64,}$/);
  expect(new Set(all).size).toBe(all.length);
  expect(readFileSync(join(server, '.env'), 'utf8')).not.toMatch(/tobemodified/i);
  expect(run('--force').status).toBe(0);
  const second = envOf(readFileSync(join(server, '.env'), 'utf8'));
  for (const key of SECRETS) expect(second[key]).not.toBe(first[key]);
});

it('development only: AI_FAKE, no Anthropic key, SQLite in the worktree, file emails, loopback, no URLs', () => {
  run('--port', '1341');
  const text = readFileSync(join(server, '.env'), 'utf8');
  const env = envOf(text);
  expect(env).toMatchObject({
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: '1341',
    AI_FAKE: '1',
    OFF_FAKE: '1',
    ANTHROPIC_API_KEY: '',
    DATABASE_CLIENT: 'sqlite',
    DATABASE_FILENAME: '.tmp/data.db',
    EMAIL_PROVIDER: 'file',
    NOKARU_PUBLIC_URL: '',
    PUBLIC_URL: '',
    TRUSTED_ORIGINS: '',
    DEV_ADMIN_EMAIL: '',
    DEV_ADMIN_PASSWORD: '',
  });
  for (const key of Object.keys(env)) expect(key).not.toMatch(/^(CLOUD_|DATABASE_(HOST|PASSWORD|URL)|EMAIL_SMTP_|RESEND_|NOKARU_OFF_CONTACT)/);
  for (const value of Object.values(env)) expect(value).not.toMatch(/https?:\/\//);
});

it('refuses to overwrite without --force, leaving the file as it was', () => {
  writeFileSync(join(server, '.env'), 'MINE=1\n');
  const out = run();
  expect(out.status).not.toBe(0);
  expect(out.stderr).toMatch(/exists: refusing to overwrite/);
  expect(readFileSync(join(server, '.env'), 'utf8')).toBe('MINE=1\n');
});

it('never writes through a symlink, even with --force', () => {
  const elsewhere = join(root, 'elsewhere.env');
  writeFileSync(elsewhere, 'THEIRS=1\n');
  symlinkSync(elsewhere, join(server, '.env'));
  const out = run('--force');
  expect(out.status).not.toBe(0);
  expect(out.stderr).toMatch(/symlink/);
  expect(readFileSync(elsewhere, 'utf8')).toBe('THEIRS=1\n');
});

it('never replaces a directory named .env, even with --force (security on #405)', () => {
  mkdirSync(join(server, '.env'));
  const out = run('--force');
  expect(out.status).not.toBe(0);
  expect(out.stderr).toMatch(/not a regular file/);
  expect(execFileSync('ls', ['-a', join(server, '.env')], { encoding: 'utf8' }).trim().split('\n')).toEqual(['.', '..']);
});

it('refuses when .env is not git-ignored, or the port is bad; leaves no temp file', () => {
  writeFileSync(join(root, '.gitignore'), '');
  expect(run().stderr).toMatch(/not git-ignored/);
  expect(existsSync(join(server, '.env'))).toBe(false);
  writeFileSync(join(root, '.gitignore'), '.env\n');
  for (const port of ['80', 'x', '70000']) expect(run('--port', port).status).not.toBe(0);
  expect(execFileSync('ls', ['-a', server], { encoding: 'utf8' })).not.toMatch(/\.env\.local-env\./);
});

describe('the guards for a future .env.example (QA 3 on #405)', () => {
  const withExample = (extra: string) => writeFileSync(join(server, '.env.example'), `${readFileSync(join(SERVER, '.env.example'), 'utf8')}\n${extra}\n`);

  it.each([
    ['a URL on a key it doesn’t own', 'NEW_WEBHOOK=https://hooks.example.org/x', /URL survived/],
    ['a placeholder secret on a key it doesn’t own', 'NEW_SALT=tobemodified', /placeholder secret survived/],
  ])('%s: refused, no .env written, no temp file left', (_n, line, message) => {
    withExample(line);
    const out = run();
    expect(out.status).not.toBe(0);
    expect(out.stderr).toMatch(message);
    expect(existsSync(join(server, '.env'))).toBe(false);
    expect(execFileSync('ls', ['-a', server], { encoding: 'utf8' })).not.toMatch(/\.env\.local-env\./);
  });

  it.each([
    ['a URL', 'NEW_WEBHOOK = https://hooks.example.org/x', /URL survived/],
    ['a placeholder', '  export NEW_SALT = tobemodified', /placeholder secret survived/],
  ])('%s written as dotenv also reads it (spaces, export) is refused too (QA 3 on #405)', (_n, line, message) => {
    withExample(line);
    const out = run();
    expect(out.status).not.toBe(0);
    expect(out.stderr).toMatch(message);
    expect(existsSync(join(server, '.env'))).toBe(false);
  });

  it.each([
    ['fresh secrets', null],
    // A random hex secret holds "9999" about 1% of the time: the check is on the example's value, not a substring
    ['secrets that contain 9999', `9999${'ab'.repeat(30)}`],
  ])('a key it owns, or one it drops, written with spaces or export: replaced once, or dropped (%s)', (_n, secret) => {
    if (secret) forceSecret(secret);
    withExample(['PORT = 9999', 'export ANTHROPIC_API_KEY = sk-ant-not-a-real-key', ' CLOUD_APP_URL = x', 'export DATABASE_PASSWORD=x'].join('\n'));
    expect(run('--port', '1345').status).toBe(0);
    const text = readFileSync(join(server, '.env'), 'utf8');
    expect(text.match(/^PORT\b.*$/gm)).toEqual(['PORT=1345']);
    expect(text.match(/ANTHROPIC_API_KEY.*$/gm)).toEqual(['ANTHROPIC_API_KEY=']);
    const settings = text.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    expect(settings).not.toMatch(/CLOUD_APP_URL|DATABASE_PASSWORD|sk-ant/);
    // The example's `PORT = 9999` left no line set to it, under any key
    expect(settings).not.toMatch(/=\s*9999\s*$/m);
    if (secret) expect(Object.values(envOf(text))).toContain(secret);
  });

  it('an Anthropic key in the example never survives: the script always writes its own, empty', () => {
    withExample('ANTHROPIC_API_KEY=sk-ant-not-a-real-key');
    expect(run().status).toBe(0);
    const text = readFileSync(join(server, '.env'), 'utf8');
    expect(text).not.toContain('sk-ant');
    expect(text.match(/^ANTHROPIC_API_KEY=/gm)).toEqual(['ANTHROPIC_API_KEY=']);
  });

  it('Cloud, remote database, SMTP and Resend keys are dropped even when uncommented', () => {
    // NOKARU_OFF_CONTACT too (security on #433): a real contact never lands in a local .env
    withExample(['CLOUD_APP_URL=x', 'DATABASE_PASSWORD=x', 'DATABASE_HOST=x', 'DATABASE_URL=x', 'EMAIL_SMTP_PASS=x', 'RESEND_API_KEY=x', 'NOKARU_OFF_CONTACT=ops@example.org'].join('\n'));
    expect(run().status).toBe(0);
    const env = envOf(readFileSync(join(server, '.env'), 'utf8'));
    for (const key of ['CLOUD_APP_URL', 'DATABASE_PASSWORD', 'DATABASE_HOST', 'DATABASE_URL', 'EMAIL_SMTP_PASS', 'RESEND_API_KEY', 'NOKARU_OFF_CONTACT']) expect(env).not.toHaveProperty(key);
  });
});
