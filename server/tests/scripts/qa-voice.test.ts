/** scripts/qa-voice.ts's guards (docs/qa/voice-commands.md): local servers and QA accounts only. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { QA_VOICE_TOOLS, envFileOf, loadedDatabase, localOrigin, localServer, qaEmail, toolCall } from '../../scripts/qa-voice-guards';

const APP = path.join(path.sep, 'work', 'nokaru', 'server');
const LOCAL = { NODE_ENV: 'development', DATABASE_CLIENT: 'sqlite', DATABASE_FILENAME: '.tmp/data.db', HOST: '127.0.0.1', PORT: '1337', PUBLIC_URL: '', NOKARU_PUBLIC_URL: '' };

describe('localServer', () => {
  it('a local-env.sh server passes, answering on 127.0.0.1:PORT or its local public URL', () => {
    expect(localServer(LOCAL, APP)).toEqual({ ok: true, origin: 'http://127.0.0.1:1337' });
    expect(localServer({ ...LOCAL, PORT: '1440' }, APP)).toEqual({ ok: true, origin: 'http://127.0.0.1:1440' });
    expect(localServer({ ...LOCAL, PUBLIC_URL: 'http://localhost:1337/' }, APP)).toEqual({ ok: true, origin: 'http://localhost:1337' });
    expect(localServer({ ...LOCAL, DATABASE_FILENAME: '' }, APP)).toMatchObject({ ok: true });
  });

  it.each([
    ['production', { NODE_ENV: 'production' }],
    ['postgres', { DATABASE_CLIENT: 'postgres' }],
    ['a database outside .tmp', { DATABASE_FILENAME: 'data.db' }],
    ['a database escaping .tmp', { DATABASE_FILENAME: '.tmp/../prod.db' }],
    ['a public HOST', { HOST: '0.0.0.0' }],
    ['a remote HOST', { HOST: 'db.example.com' }],
    ['Strapi Cloud', { CLOUD_APP_URL: 'https://nokaru.strapiapp.com' }],
    ['a remote public URL', { PUBLIC_URL: 'https://api.nokaru.app' }],
    ['a remote override', { NOKARU_PUBLIC_URL: 'https://api.nokaru.app' }],
    ['a bad port', { PORT: 'x' }],
  ])('refuses %s', (_name, over) => {
    expect(localServer({ ...LOCAL, ...over }, APP)).toMatchObject({ ok: false });
  });
});

describe('envFileOf (QA 3 on #795)', () => {
  it('the guard reads the file Strapi will load: ENV_PATH when set, else the app’s .env, never the current directory’s', () => {
    expect(envFileOf({}, APP)).toBe(path.join(APP, '.env'));
    expect(envFileOf({ ENV_PATH: '/srv/other/prod.env' }, APP)).toBe(path.resolve('/srv/other/prod.env'));
    expect(envFileOf({ ENV_PATH: '' }, APP)).toBe(path.join(APP, '.env'));
  });
});

describe('loadedDatabase (Security on #795)', () => {
  const sqlite = (filename: string) => ({ client: 'sqlite', connection: { filename }, useNullAsDefault: true });
  it('passes only the SQLite file inside .tmp that Strapi actually loaded, outside production', () => {
    expect(loadedDatabase(sqlite(path.join(APP, '.tmp', 'data.db')), 'development', APP)).toEqual({ ok: true });
    for (const [conn, env] of [
      [sqlite(path.join(APP, '.tmp', 'data.db')), 'production'],
      [{ client: 'postgres', connection: { connectionString: 'postgres://db.example.com/nokaru' } }, 'development'],
      [sqlite(path.join(APP, 'data.db')), 'development'],
      [sqlite(path.join(APP, '.tmp', '..', 'prod.db')), 'development'],
      [sqlite(''), 'development'],
      [{ client: 'sqlite' }, 'development'],
      [null, 'development'],
    ] as const) {
      expect(loadedDatabase(conn, env, APP)).toMatchObject({ ok: false });
    }
  });
});

describe('qaEmail', () => {
  it('only @example.test accounts', () => {
    expect(qaEmail('QA1@Example.test')).toEqual({ ok: true, email: 'qa1@example.test' });
    for (const bad of [undefined, '', 'owner@gmail.com', 'qa@example.test.evil.com', 'qa@sub.example.test', 'a b@example.test']) expect(qaEmail(bad)).toMatchObject({ ok: false });
  });
});

describe('localOrigin', () => {
  it('a saved token is only ever sent to a local server', () => {
    expect(localOrigin('http://127.0.0.1:1337')).toEqual({ ok: true, origin: 'http://127.0.0.1:1337' });
    expect(localOrigin('http://qa.localhost:1337/x')).toEqual({ ok: true, origin: 'http://qa.localhost:1337' });
    for (const bad of ['https://api.nokaru.app', 'http://127.0.0.1.evil.com', 'file:///etc/passwd', 'nonsense']) expect(localOrigin(bad)).toMatchObject({ ok: false });
  });
});

describe('toolCall', () => {
  it('only the live voice tools, with a JSON object of arguments', () => {
    expect(toolCall('log_set', '{"reps":8}')).toEqual({ ok: true, tool: 'log_set', args: { reps: 8 } });
    expect(toolCall('end_workout', undefined)).toEqual({ ok: true, tool: 'end_workout', args: {} });
    // mcp-voice-control.md §13: the standalone rating tool, for a device pass
    expect(toolCall('rate_set', '{"effort":"hard"}')).toEqual({ ok: true, tool: 'rate_set', args: { effort: 'hard' } });
    expect(QA_VOICE_TOOLS).toEqual(expect.arrayContaining(['start_workout', 'log_set', 'rate_set', 'skip_lift', 'set_next_weight', 'add_lift', 'end_workout']));
    for (const [tool, json] of [
      ['log_meal', '{}'],
      ['get_today', undefined],
      [undefined, undefined],
      ['log_set', '[1]'],
      ['log_set', 'null'],
      ['log_set', '{oops'],
    ] as const) {
      expect(toolCall(tool, json)).toMatchObject({ ok: false });
    }
  });
});

describe('the script with an ENV_PATH file (QA 3 on #795)', () => {
  const SERVER = path.resolve(__dirname, '..', '..');
  const run = (envFile: string) =>
    spawnSync(process.execPath, [path.join(SERVER, 'node_modules/ts-node/dist/bin.js'), '--transpile-only', 'scripts/qa-voice.ts', 'grant', 'qa@example.test'], {
      cwd: SERVER,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', ENV_PATH: envFile },
      encoding: 'utf8',
      timeout: 60_000,
    });

  it.each([
    ['Postgres', 'DATABASE_CLIENT=postgres\nDATABASE_URL=postgres://db.example.com/nokaru\n', /DATABASE_CLIENT=postgres/],
    ['production', 'NODE_ENV=production\n', /NODE_ENV=production/],
  ])('refuses before booting when ENV_PATH names a %s server', (_name, body, said) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'qa-voice-'));
    try {
      const file = path.join(dir, 'other.env');
      writeFileSync(file, body);
      const res = run(file);
      expect(res.status).toBe(2);
      expect(res.stderr).toMatch(said);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
