import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Opaque page cursors, bound to the user and the tool and HMAC-signed, so a cursor can't be forged,
 * replayed by another user, or reused with another tool.
 */
export class CursorError extends Error {}

export function createCursors(secret: string) {
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('base64url');
  return {
    encode(userId: number, tool: string, position: unknown): string {
      const body = Buffer.from(JSON.stringify({ u: userId, t: tool, p: position })).toString('base64url');
      return `${body}.${sign(body)}`;
    },
    decode(userId: number, tool: string, cursor: unknown): unknown {
      if (typeof cursor !== 'string' || cursor.length > 1024) throw new CursorError('invalid cursor');
      const [body, mac] = cursor.split('.');
      if (!body || !mac) throw new CursorError('invalid cursor');
      const expected = Buffer.from(sign(body));
      const given = Buffer.from(mac);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new CursorError('invalid cursor');
      let parsed: { u?: unknown; t?: unknown; p?: unknown };
      try {
        parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      } catch {
        throw new CursorError('invalid cursor');
      }
      if (parsed.u !== userId || parsed.t !== tool) throw new CursorError('cursor belongs to another user or tool');
      return parsed.p;
    },
  };
}
