# nokaru-admin

The "Nokaru" area of the Strapi admin: running the service. A local plugin, compiled with the app.
The server is in `server/`, loaded from `dist/` by `strapi-server.js`. The admin UI is in `admin/`,
bundled by `strapi build` through `package.json` `exports['./strapi-admin']`.

| Page | Routes | Actions |
|---|---|---|
| Sign-ups (N1, N2) | `GET /signups`, `POST /signups/:id/approve\|reject`, `POST /signups/approve` | `signups.read`, `signups.approve` |
| Stats (N3) | `GET /stats?range=` | `stats.read` |
| Accounts (N4) | `POST /accounts/lookup`, `GET /accounts/:id/connected-apps`, `POST /accounts/:id/:action` | `accounts.read`, `accounts.manage` |
| Notices (N5) | `GET\|POST /notices`, `PUT /notices/:id`, `POST /notices/:id/end`, `GET\|PUT /app-config` | `notices.manage` |

**Every route** is admin API only, with `admin::isAuthenticatedAdmin` plus `admin::hasPermissions`
on one of the plugin's actions. `tests/api/nokaru-admin-signups.test.ts` checks the route table and
pins the live router. Super Admin holds every action; an Operator role later is configuration.

**Everything calls services, never HTTP:** end-users' user, role and user-security services, the
connector's oauth and grants services, and the app's `approveUserById`.

## The audit log

`plugin::nokaru-admin.audit-entry` holds `{ adminId, action, targetDocumentId, result, at }`, by ids
only: never an email or a name. It's hidden in the Content Manager and the Content-Type Builder, has
no routes (nothing can read, change or delete it over the API), and rows are purged after a year.
It covers what is done through this area only. The end-users plugin's own security panel in the
Content Manager reports through its own events.

Every audited operation **fails closed**: if its audit row can't be written, the operation doesn't
happen. There are two ways to get that, and which one is used depends on how the operation writes:

1. **In one transaction (sign-ups: approve, reject; notices: create, update, end; the minimum app version).** The decision, the change and the audit row
   run in one `strapi.db.transaction`, so a failed audit write rolls the change back. This works
   because the change (the role update, the user delete with its cascade) goes through the Document
   Service, which joins the transaction.
2. **Audit row first (accounts: sign-out, disconnect-apps, resend-verification, unlock, and the
   reads).** The row is written **before** the action, so if it can't be written nothing is done. If
   the action then throws, the row is marked `failed`. The row is written as **`started`** and settled
   to `ok` or `failed` afterwards (SEC-058), so a crash, or a settle write that fails, leaves an honest
   `started` (outcome unknown) rather than a false `ok`. The action's own error is always what the
   caller sees.
   - Why not one transaction: end-users' engine writes some state through the **raw knex
     connection**, outside any transaction. Its lockout counter is one example, which `unlock`
     clears.
   - Inside a transaction, that write waits for the connection the transaction holds. On SQLite's
     single connection it waits forever (it hung in testing), and on Postgres it wouldn't be atomic
     with the audit row anyway.
   - Reads (the lookup, connected apps) also write their row before returning anything.

A new operation picks pattern 1 when everything it writes goes through the Document Service, and
pattern 2 otherwise. Its tests cover the failed audit write either way.
