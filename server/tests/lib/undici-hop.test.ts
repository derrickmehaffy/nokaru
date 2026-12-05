/**
 * The real undici hop (lib/safe-fetch.ts `undiciHop`) against a local stub server. fetchPage closes a
 * response without reading it on a redirect, a non-200 status, a non-html type and a body past 2 MB;
 * closing it must leave no unhandled error, and each case is ImportFailed (which the import answers as
 * 422 import_failed, recipe-import-url.test.ts). The stub is plain http on 127.0.0.1, so the import's
 * own dispatcher (which refuses loopback, tested in safe-fetch.test.ts) is swapped for a plain Agent.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { Agent } from 'undici';

import { FETCH_LIMITS, ImportFailed, fetchPage, undiciHop, type HopFn } from '../../src/lib/safe-fetch';

let server: Server;
let base: string;
const agent = new Agent({ keepAliveTimeout: 1, keepAliveMaxTimeout: 1 });

/** Uncaught errors: a test fails if any appear. */
const fatal: unknown[] = [];
const onFatal = (error: unknown) => fatal.push(error);

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    // A body well past what undici buffers before the reader asks, so it's really unread
    const filler = 'x'.repeat(256 * 1024);
    if (path.startsWith('/redirect')) {
      res.writeHead(301, { location: '/page', 'content-type': 'text/html' });
      res.end(`<p>${filler}</p>`);
    } else if (path.startsWith('/missing')) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end(`<p>${filler}</p>`);
    } else if (path.startsWith('/image')) {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.alloc(256 * 1024));
    } else if (path.startsWith('/huge')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('y'.repeat(FETCH_LIMITS.maxBytes + 64 * 1024));
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><body><p>Hello</p></body></html>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.on('uncaughtException', onFatal);
});
afterAll(async () => {
  process.off('uncaughtException', onFatal);
  await agent.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  fatal.length = 0;
});

/** The real hop, with the checked https URL mapped onto the stub (same path). */
const hop: HopFn = (url, signal) => undiciHop(agent)(new URL(`${base}${url.pathname}`), signal);
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

it.each([
  ['a redirect', '/redirect'],
  ['a non-200 status', '/missing'],
  ['a non-html type', '/image'],
])('closing an unread body on %s never emits an unhandled error', async (_n, path) => {
  const res = await hop(new URL(`https://example.com${path}`), AbortSignal.timeout(5_000));
  await res.close();
  await settle();
  expect(fatal).toEqual([]);
});

it.each([
  ['a redirect to a refused address', '/redirect', 'blocked'],
  ['a 404', '/missing', 'status'],
  ['an image', '/image', 'type'],
  ['a body past 2 MB', '/huge', 'too big'],
])('fetchPage through the real hop: %s is ImportFailed, and the process carries on', async (_n, path, why) => {
  const own = new Set<string>();
  const run = fetchPage(new URL(`https://example.com${path}`), path === '/redirect' ? redirectToLoopback : hop, AbortSignal.timeout(5_000), own);
  const error = await run.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ImportFailed);
  if (why !== 'blocked') expect((error as ImportFailed).why).toBe(why);
  await settle();
  expect(fatal).toEqual([]);
});

/** A redirect whose Location the stub sets to /page, rewritten to a host checkUrl refuses. */
const redirectToLoopback: HopFn = async (url, signal) => {
  const res = await hop(url, signal);
  return { ...res, location: 'https://localhost/page' };
};

it('a normal page still reads', async () => {
  expect(await fetchPage(new URL('https://example.com/page'), hop, AbortSignal.timeout(5_000), new Set())).toContain('Hello');
});
