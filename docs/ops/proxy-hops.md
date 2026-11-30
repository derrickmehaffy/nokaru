# How to measure proxy hops on Strapi Cloud (`PROXY_MAX_IPS`)

**Who this is for:** the owner, once, on the production server, and again whenever something new is
put in front of it, such as a CDN or Cloudflare on a custom domain. It takes about ten minutes.

## Why it matters

Several protections count requests **per client IP address**:

- the sign-in and password-reset limits;
- the two-step code checks;
- the Claude connector's sign-in and OAuth limits.

The **email limits are not per IP.** They count by the **address the email goes to** and its
**inbox** (so `name+tag@` variants share one budget), plus a **daily ceiling** on all auth emails
actually sent. A wrong `PROXY_MAX_IPS` doesn't weaken them. It only changes how fast a single
client can reach them.

On Strapi Cloud, requests reach the server through one or more proxies. Each proxy adds the address
it received the request from to the `X-Forwarded-For` header. `PROXY_MAX_IPS` tells the server how
many of those entries, counted **from the end**, were written by proxies it can trust. The server
uses the entry that many places from the end as the client's address.

- If the value is **right**, every client gets its own address, so one person hitting a limit
  doesn't affect anyone else.
- If it's wrong, see "What goes wrong" below.

The current default is **1** (`server/src/lib/proxy.ts`). That's right if Strapi Cloud's own edge
is the only proxy. This guide confirms it, or tells you the right number.

## 1. Measure the hop count (admin only, no new public endpoint)

The server already has a temporary, admin-only check for this: `GET /admin-debug/xff`, in the
`nokaru-ops` plugin. It needs an admin login, and it only answers **counts and yes/no flags**. It
never returns an address, and it logs nothing.

1. **Get your admin token**, without sharing it anywhere:
   - sign in to the admin panel at `https://api.nokaru.app/admin`;
   - open your browser's developer tools, then the **Network** tab;
   - click any request to `api.nokaru.app` (for example, reload the page);
   - copy the value of its `Authorization` request header. It starts with `Bearer `.

   This token is as powerful as your admin password. Use it only in your own terminal. Don't paste
   it into a chat, a ticket or a file. It expires on its own.

2. **Send the request twice** from your own terminal, replacing `<TOKEN>` with the copied value:

   ```bash
   curl -s https://api.nokaru.app/admin-debug/xff -H "Authorization: Bearer <TOKEN>"
   ```

   ```bash
   curl -s https://api.nokaru.app/admin-debug/xff -H "Authorization: Bearer <TOKEN>" -H "X-Forwarded-For: 203.0.113.7"
   ```

   `203.0.113.7` is a documentation-only address (RFC 5737). It stands in for an address a client
   made up.

3. **Read the answers.** Each one looks like
   `{"xffEntries":N,"ipsCount":…,"hasXRealIp":…,"hasCfConnectingIp":…}`.
   - In the first answer, **`xffEntries` is the hop count**: the number of proxies that each added
     one entry.
   - In the second, `xffEntries` should be **one more** than in the first, because the made-up
     entry stays at the front. If it is, the hop count is confirmed.
   - `hasCfConnectingIp: true` means Cloudflare is in front, so there's at least one more hop than
     Strapi Cloud's own.

4. **Repeat it once from another network**, such as your phone's mobile data. The count should be
   the same. If the two networks give different counts, don't guess: leave the default and ask the
   server session to look at it.

## 2. Set the value

- In the Strapi Cloud dashboard, open the project's **environment variables**. Set
  **`PROXY_MAX_IPS` to the hop count you measured**, a whole number from 1 to 10, then redeploy.
- If you measured **1**, you can leave it unset, because 1 is the default. Setting it explicitly
  documents the decision.
- Don't use `off`. That's only for a server with no proxy in front, which is never the case on
  Strapi Cloud.

## 3. Check that it works

1. **The server trusts the right number of entries.** Run the second command from step 1.2 again.
   `ipsCount` should now equal `PROXY_MAX_IPS`.
2. **Use a test account** (an `@example.test` address), never a real user's. Do these three steps
   within about 10 seconds. Use **at most 4 wrong passwords in total**, because 5 locks the account
   for 15 minutes and would hide the result.
   - **From network A** (your computer), sign in with a **wrong** password 3 times in quick
     succession. The next try gets "too many requests" (HTTP 429). Stop there.
   - **A made-up header doesn't help.** From network A, send **one** more wrong sign-in with a
     made-up `X-Forwarded-For: 203.0.113.8` header. It should **still be 429**. If you get "wrong
     email or password" (401) instead, the server took the made-up address as yours: **the value is
     too high, so lower it at once.**
   - **Two clients are kept apart.** From network B (your phone on mobile data, not your home
     Wi-Fi), sign in once to the test account with the **right** password. It should **work**. If
     network B also gets 429, every client is sharing one address: the value is too low.

If the test account does get locked, unlock it from the admin's End users › Security panel.

## What goes wrong if the value is wrong

| Value | Effect | Risk |
|---|---|---|
| **Too low** (for example, 1 when there are 2 hops) | The server reads a proxy's address as the client's, so **every client shares one bucket**. | **One person can lock everyone out** of signing in, resets and codes for a while (a denial of service). There's no security bypass. |
| **Too high** (for example, 2 when there's 1 hop) | The server reads an entry the **client wrote itself** as its address. | **Attackers can make up a new address on every request** and skip every per-IP limit. That opens up password guessing and code guessing, and lets one client spend the daily email ceiling much faster. The per-address email limits still hold. **This is the dangerous direction.** |
| **Right** | Each client is counted on its own. | — |

**If you're unsure, err low.** A value that's too low costs availability. A value that's too high
costs security.

## Afterwards

- Tell the PM the measured value. Security then closes **SEC-002**.
- The `nokaru-ops` plugin (`/admin-debug/xff`) was only meant for this measurement. Remove it in a
  small PR once the value is set, along with its entry in `config/plugins.ts`.
- **Measure again** whenever the network path changes: a CDN, Cloudflare or another custom-domain
  proxy, or a change of host.
