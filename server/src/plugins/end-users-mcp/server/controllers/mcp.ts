type Ctx = { status: number; body: unknown; set(name: string, value: string): void };

/** The MCP endpoint. The handler itself arrives with M4; GET and DELETE are never served. */
export default () => ({
  async post(ctx: Ctx) {
    ctx.status = 501;
    ctx.body = { error: 'not_implemented' };
  },
  async notAllowed(ctx: Ctx) {
    ctx.set('Allow', 'POST');
    ctx.status = 405;
    ctx.body = { error: 'method_not_allowed' };
  },
});
