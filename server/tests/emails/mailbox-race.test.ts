/**
 * The test mailbox never reads a half-written email (QA 2, #213's server-checks: "Unexpected end of
 * JSON input" from tests/helpers/mailbox.ts, then every later test in the file failed).
 * - The file provider writes atomically: a temporary name, then a rename to `*.json`.
 * - The helper skips a file it can't parse yet and looks again until its timeout.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { MAILBOX_DIR, emailCount, latestEmail } from '../helpers/mailbox';

// The provider in this checkout, not whichever one node_modules links to
// eslint-disable-next-line @typescript-eslint/no-require-imports
const provider = require('../../providers/email-file') as {
  init(options: { dir?: string }, settings?: object): { send(options: Record<string, string>): Promise<void> };
};

describe('the helper and a half-written file', () => {
  const to = `half.${randomUUID().slice(0, 8)}@example.test`;
  const file = path.join(MAILBOX_DIR, `0000000000000-0-000000-${randomUUID().slice(0, 6)}.json`);
  const email = { to, from: null, replyTo: null, subject: 'Your code', text: 'Open https://example.test/x', html: '', sentAt: new Date().toISOString() };
  const full = JSON.stringify(email, null, 2);

  beforeAll(() => fs.mkdirSync(MAILBOX_DIR, { recursive: true }));
  afterEach(() => fs.rmSync(file, { force: true }));

  it('a file cut off mid-write is skipped, not a throw', () => {
    fs.writeFileSync(file, full.slice(0, 40));
    expect(() => emailCount(to)).not.toThrow();
    expect(emailCount(to)).toBe(0);
  });

  it('latestEmail keeps looking and returns the email once the file is complete', async () => {
    fs.writeFileSync(file, full.slice(0, 40));
    setTimeout(() => fs.writeFileSync(file, full), 150);
    const got = await latestEmail(to, { timeoutMs: 3_000 });
    expect(got).toMatchObject({ subject: 'Your code', links: ['https://example.test/x'] });
  });

  it('a file that never completes still ends in the usual timeout error', async () => {
    fs.writeFileSync(file, full.slice(0, 40));
    await expect(latestEmail(to, { timeoutMs: 200 })).rejects.toThrow(`No email for ${to} within 200 ms`);
  });
});

describe('the file provider writes atomically', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-mail-'));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('while the content is being written no *.json exists; after, exactly one, complete, and no leftovers', async () => {
    const write = fs.writeFileSync;
    const seenDuringWrite: string[][] = [];
    jest.spyOn(fs, 'writeFileSync').mockImplementation(((target: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      seenDuringWrite.push(fs.readdirSync(dir).filter((n) => n.endsWith('.json')));
      (write as (...a: unknown[]) => void)(target, ...rest);
      seenDuringWrite.push(fs.readdirSync(dir).filter((n) => n.endsWith('.json')));
    }) as typeof fs.writeFileSync);

    await provider.init({ dir }).send({ to: 'sam@example.test', subject: 'Hi', text: 'Hello' });

    expect(seenDuringWrite).toEqual([[], []]);
    const names = fs.readdirSync(dir);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/\.json$/);
    expect(JSON.parse(fs.readFileSync(path.join(dir, names[0]), 'utf8'))).toMatchObject({ to: 'sam@example.test', subject: 'Hi', text: 'Hello' });
  });

  it('many sends at once: every file parses', async () => {
    const mail = provider.init({ dir });
    await Promise.all(Array.from({ length: 20 }, (_, i) => mail.send({ to: `n${i}@example.test`, subject: `S${i}`, text: 'x'.repeat(10_000) })));
    const names = fs.readdirSync(dir);
    expect(names.filter((n) => n.endsWith('.json'))).toHaveLength(20);
    expect(names.filter((n) => !n.endsWith('.json'))).toEqual([]);
    for (const n of names) expect(() => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))).not.toThrow();
  });
});
